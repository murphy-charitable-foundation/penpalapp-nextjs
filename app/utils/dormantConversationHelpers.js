import { createHash, randomUUID } from "node:crypto";
import { domainToASCII } from "node:url";
import { db } from "../firebaseAdmin";
import { sendEmailMessage } from "./email";
import { isReminderDue, timestampMillis } from "./dormantConversationPolicy.js";
import generateDormantConversationEmailTemplate from "../api/dormantConversation/emailTemplate";

const digest = (value) => createHash("sha256").update(value).digest("hex");
const SEND_LEASE_MS = 5 * 60 * 1000;
const UNCERTAIN_RETRY_MS = 14 * 24 * 60 * 60 * 1000;
const PUBLIC_APP_ORIGIN = "https://penpal.murphycharity.org";

function reminderOrigin() {
  const configured = process.env.NEXT_PUBLIC_BASE_URL?.trim();
  if (!configured) return PUBLIC_APP_ORIGIN;
  if (!URL.canParse(configured)) return null;
  const url = new URL(configured);
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;

  // A loopback link is only useful when both the app and the mail capture are local.
  const loopback = /^(?:localhost\.?|127\.\d+\.\d+\.\d+|\[?::1\]?)$/i;
  if (loopback.test(url.hostname)) {
    if (!loopback.test(process.env.CPANEL_SMTP_HOST)) return null;
    return ["http:", "https:"].includes(url.protocol) ? url.origin : null;
  }
  return url.protocol === "https:" ? url.origin : null;
}

function address(value) {
  const normalized = String(value?.address ?? value ?? "").trim().toLowerCase();
  const at = normalized.lastIndexOf("@");
  if (at < 0) return normalized;
  const domain = normalized.slice(at + 1);
  // Nodemailer uses ASCII domains in SMTP acknowledgments. Normalize the
  // recipient and its journal key the same way, without repairing malformed
  // addresses or letting URL delimiters silently truncate a domain.
  if (!/[^\u0020-\u007e]/u.test(domain) || /[\s/\\#?%@:[\]]/u.test(domain)) return normalized;
  const asciiDomain = domainToASCII(domain);
  return asciiDomain ? `${normalized.slice(0, at)}@${asciiDomain}` : normalized;
}
const recipientKey = (value) => digest(address(value));
const formatList = (values) => values.length < 2 ? values.join("") :
  `${values.slice(0, -1).join(", ")} and ${values.at(-1)}`;

function failure(conversationId, reason, code) {
  return { success: false, conversationId, reason, code, error: "Reminder delivery did not complete." };
}

function definitelyNotDelivered(error) {
  if (error?.responseCode >= 400 && error.responseCode < 600) return true;
  if (["EMAIL_CONFIG", "EAUTH", "EENVELOPE", "EDNS"].includes(error?.code)) return true;
  if (error?.code === "EMESSAGE") return ["API", "MAIL FROM"].includes(error.command);

  // Nodemailer also uses CONN for disconnects while awaiting the final DATA reply.
  return error?.command === "CONN" && (
    error.syscall === "connect" ||
    (error.code === "ETIMEDOUT" && ["Connection timeout", "Greeting never received"].includes(error.message))
  );
}

async function sendAttempt(mail, pending, conversationId, reason) {
  try {
    const result = await sendEmailMessage(mail);
    const confirmed = new Set((result?.accepted || []).map(address));
    const rejected = new Set((result?.rejected || []).map(address));
    return {
      accepted: pending.filter((recipient) => confirmed.has(recipient)),
      uncertain: pending.filter((recipient) => !confirmed.has(recipient) && !rejected.has(recipient)),
    };
  } catch (error) {
    report(error, conversationId, reason);
    return definitelyNotDelivered(error)
      ? { accepted: [], uncertain: [], errorCode: "email-rejected" }
      : { accepted: [], uncertain: pending };
  }
}

function activeHolds(previous, pending, now) {
  if (!previous) return {};
  const holds = {};
  // Older uncertain journals have one deadline and no per-recipient breakdown.
  let legacyDeadline = 0;
  if (previous.state === "uncertain" && !previous.holdUntil) {
    const completed = timestampMillis(previous.completedAt ?? previous.startedAt);
    legacyDeadline = Number.isFinite(completed)
      ? completed + UNCERTAIN_RETRY_MS : timestampMillis(previous.nextAttemptAt);
  }
  // A crashed sender may already have delivered the message. Count the hold
  // from that attempt, even if the next admin visit happens several days later.
  const started = timestampMillis(previous.startedAt);
  const interruptedUntil = (Number.isFinite(started) ? started : now) + UNCERTAIN_RETRY_MS;
  for (const recipient of pending) {
    const key = recipientKey(recipient);
    let deadline = previous.holdUntil?.[key] ?? legacyDeadline;
    if (previous.state === "sending" &&
        (!previous.inFlightRecipients || previous.inFlightRecipients.includes(key))) {
      deadline = Math.max(deadline, interruptedUntil);
    }
    if (deadline > now) holds[key] = deadline;
  }
  return holds;
}

function deliveryState(remaining, holds) {
  if (!remaining.length) return "sent";
  return remaining.some((recipient) => !holds[recipientKey(recipient)]) ? "retryable" : "uncertain";
}

function report(error, conversationId, reason) {
  console.error("Dormant reminder delivery failed", { error, conversationId, reason });
}

function makeMessage(conversationId, members, toEmails, reason, recipients, baseUrl) {
  const names = members.map(({ firstName = "", lastName = "" }) =>
    [firstName, lastName].filter(Boolean).join(" ")).filter(Boolean);
  const admin = reason === "admin";
  const participants = [formatList(names), formatList(toEmails)].filter(Boolean).join(" · ");
  const message = admin
    ? `Conversation ${conversationId}${participants ? ` (${participants})` : ""} has been inactive for at least four weeks. Please consider contacting the participants.`
    : "It has been at least two weeks since the last message in your conversation. Take a moment to catch up with your pen pal. " +
      "If you need to sign in, you can find this conversation in your inbox.";
  const buttonUrl = admin ? `${baseUrl}/admin` : `${baseUrl}/conversation/${encodeURIComponent(conversationId)}`;
  const buttonLabel = admin ? "Open admin dashboard" : "Open conversation";
  return {
    ...(admin ? { to: recipients } : { bcc: recipients }),
    from: process.env.PENPAL_EMAIL,
    subject: "Conversation reminder",
    text: `${message}\n\n${buttonLabel}\n${buttonUrl}`,
    html: generateDormantConversationEmailTemplate({
      baseUrl,
      recipientName: admin ? "" : formatList(names),
      message,
      buttonUrl,
      buttonLabel,
    }),
  };
}

export async function sendEmail(conversationId, members, toEmails, reason) {
  if (!db || !["user", "admin"].includes(reason)) {
    return failure(conversationId, reason, "reminder-unavailable");
  }
  const recipients = [...new Set((reason === "admin" ? [process.env.PENPAL_EMAIL] : toEmails)
    .map(address).filter(Boolean))];
  if (!recipients.length) return failure(conversationId, reason, "missing-recipient");
  const baseUrl = reminderOrigin();
  if (!baseUrl) return failure(conversationId, reason, "invalid-reminder-origin");

  const conversationRef = db.collection("conversations").doc(conversationId);
  // This journal is server-owned. It contains recipient hashes, never email bodies.
  const deliveryRef = db.collection("dormantReminderDeliveries").doc(`${digest(conversationId)}-${reason}`);
  const claimId = randomUUID();
  let claim;
  try {
    claim = await db.runTransaction(async (transaction) => {
      const conversation = await transaction.get(conversationRef);
      if (!conversation.exists) return { skipped: true };
      const data = conversation.data();
      // Legacy conversations may not yet have denormalized message metadata.
      if (data.latest_message_created_at == null) {
        const latest = await transaction.get(conversationRef.collection("messages")
          .orderBy("created_at", "desc").limit(1));
        data.latest_message_created_at = latest.docs[0]?.data().created_at;
      }
      if (!isReminderDue(data, reason)) return { skipped: true };
      const previous = (await transaction.get(deliveryRef)).data();
      const messageAt = timestampMillis(data.latest_message_created_at);
      const sameMessage = previous?.messageAt === messageAt;
      const accepted = ["retryable", "uncertain", "sending"].includes(previous?.state) && sameMessage
        ? previous.acceptedRecipients || [] : [];
      const pending = recipients.filter((recipient) => !accepted.includes(recipientKey(recipient)));
      const now = Date.now();

      if (previous?.state === "sending" && now - timestampMillis(previous.startedAt) < SEND_LEASE_MS) {
        return { busy: true };
      }

      const holds = activeHolds(sameMessage ? previous : null, pending, now);
      const targets = pending.filter((recipient) => !holds[recipientKey(recipient)]);
      if (!targets.length && pending.length) {
        if (previous.state === "sending") {
          // Retire the expired claim, including legacy attempts without an envelope.
          transaction.set(deliveryRef, {
            conversationId, reason, claimId, state: "uncertain", messageAt,
            startedAt: previous.startedAt ?? new Date(now), completedAt: new Date(now),
            acceptedRecipients: accepted, holdUntil: holds,
          });
        }
        return { deferred: true };
      }

      const startedAt = new Date(now);
      transaction.set(deliveryRef, {
        conversationId, reason, claimId, state: "sending", messageAt, startedAt,
        acceptedRecipients: accepted, holdUntil: holds,
        inFlightRecipients: targets.map(recipientKey),
      });
      return { accepted, messageAt, startedAt, targets, holds };
    });
  } catch (error) {
    report(error, conversationId, reason);
    return failure(conversationId, reason, "claim-failed");
  }
  if (claim.skipped) return { skipped: true, conversationId, reason };
  if (claim.deferred) return { deferred: true, conversationId, reason };
  if (claim.busy) return failure(conversationId, reason, "reminder-in-progress");

  const { targets, holds, messageAt, startedAt } = claim;
  const result = targets.length
    ? await sendAttempt(
      makeMessage(conversationId, members, toEmails, reason, targets, baseUrl),
      targets, conversationId, reason,
    )
    : { accepted: [], uncertain: [] };
  const accepted = new Set([...claim.accepted, ...result.accepted.map(recipientKey)]);
  const remaining = recipients.filter((recipient) => !accepted.has(recipientKey(recipient)));
  const completedAt = new Date();
  for (const recipient of result.uncertain) {
    holds[recipientKey(recipient)] = completedAt.getTime() + UNCERTAIN_RETRY_MS;
  }
  const state = deliveryState(remaining, holds);
  // A successful retry can leave only recipients already on hold.
  const deferred = state === "uncertain" && !result.uncertain.length;
  const errorCode = state === "uncertain" ? "delivery-uncertain" : result.errorCode || "recipient-rejected";
  if (state !== "sent" && !deferred) report(new Error(errorCode), conversationId, reason);

  try {
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(deliveryRef);
      const conversation = await transaction.get(conversationRef);
      if (current.data()?.claimId !== claimId) throw new Error("Reminder claim ownership changed");
      transaction.set(deliveryRef, {
        conversationId, reason, claimId, state, messageAt,
        startedAt,
        acceptedRecipients: [...accepted], completedAt,
        holdUntil: holds,
      });
      if (state === "sent" && conversation.exists) {
        transaction.update(conversationRef, { [`${reason}_reminded_at`]: completedAt });
      }
    });
  } catch (error) {
    // Keep the existing sending claim: retrying SMTP here could duplicate a send.
    report(error, conversationId, reason);
    return failure(conversationId, reason, "delivery-record-failed");
  }
  if (deferred) return { deferred: true, conversationId, reason };
  return state === "sent"
    ? { success: true, conversationId, reason }
    : failure(conversationId, reason, errorCode);
}
