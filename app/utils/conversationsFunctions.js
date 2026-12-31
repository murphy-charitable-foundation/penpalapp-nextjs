import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { auth, db } from "../firebaseConfig";
import { getUserPfp } from "./avatarUtils";
import {
  getMessageAttachmentFileNames,
  resolveMessageAttachments,
} from "./attachments";
import { logError } from "../utils/analytics";

const DELAY = 1000;

const getUserDoc = async () => {
  const userDocRef = doc(collection(db, "users"), auth.currentUser.uid);
  const userDocSnapshot = await getDoc(userDocRef);
  return { userDocRef, userDocSnapshot };
};

export const fetchConversations = async () => {
  const retryFetch = () => setTimeout(() => fetchConversations(), DELAY);

  if (!auth.currentUser?.uid) {
    retryFetch();
    return;
  }
  const { userDocRef, userDocSnapshot } = await getUserDoc();
  if (!userDocSnapshot.exists()) return;

  const conversationQuery = query(
    collection(db, "conversations"),
    where("members", "array-contains", userDocRef),
    where("deleted_at", "==", null),
  );
  const conversationQuerySnapshot = await getDocs(conversationQuery);
  const conversations = conversationQuerySnapshot.docs;
  return conversations;
};

export const fetchConversation = async (
  id,
  lim = false,
  lastVisible = null,
) => {
  const retryFetch = () =>
    setTimeout(() => fetchConversation(id, lim, lastVisible), DELAY);

  if (!auth.currentUser?.uid) {
    retryFetch();
    return;
  }
  const { userDocSnapshot } = await getUserDoc();

  if (!userDocSnapshot.exists()) return;

  const conversationRef = doc(collection(db, "conversations"), id);
  const lRef = collection(conversationRef, "messages");
  let conversationQuery;

  if (lim) {
    conversationQuery = lastVisible
      ? query(
          lRef,
          where("status", "==", "approved"),
          orderBy("created_at", "desc"),
          startAfter(lastVisible),
          limit(lim),
        )
      : query(
          lRef,
          where("status", "==", "approved"),
          orderBy("created_at", "desc"),
          limit(lim),
        );
  } else {
    conversationQuery = lastVisible
      ? query(
          lRef,
          where("status", "==", "approved"),
          orderBy("created_at", "desc"),
          startAfter(lastVisible),
        )
      : query(
          lRef,
          where("status", "==", "approved"),
          orderBy("created_at", "desc"),
        );
  }

  try {
    const messagesSnapshot = await getDocs(conversationQuery);
    const messages = messagesSnapshot.docs
      .map((doc) => {
        return { id: doc.id, ...doc.data() };
      })
      .filter((conversationData) => conversationData.status != "draft");

    const lastDoc = messagesSnapshot.docs[messagesSnapshot.docs.length - 1];
    return {
      messages: messages.length ? messages : [],
      lastVisible: lastDoc,
    };
  } catch (e) {
    logError(e, {
      description: "Error fetching conversation: ",
    });
    return {
      messages: [],
      lastVisible: null,
    };
  }
};

export const fetchDraft = async (id, userRef, createNew = false) => {
  try {
    const conversationRef = doc(db, "conversations", id);
    const messagesRef = collection(conversationRef, "messages");

    const draftQuery = query(
      messagesRef,
      where("sent_by", "==", userRef),
      where("status", "==", "draft"),
      orderBy("drafted_at", "desc"),
      limit(1),
    );

    const draftSnapshot = await getDocs(draftQuery);

    if (!draftSnapshot.empty) {
      const draftDoc = draftSnapshot.docs[0];

      return {
        id: draftDoc.id,
        ...draftDoc.data(),
        drafted_at: draftDoc.data().drafted_at?.toDate?.() || null,
      };
    }

    if (createNew) {
      const now = new Date();
      const newDraftData = {
        sent_by: userRef,
        content: "",
        status: "draft",
        drafted_at: serverTimestamp(),
        unread: true,
        attachments: null,
      };

      const newDraftRef = doc(messagesRef);
      await setDoc(newDraftRef, newDraftData);

      return {
        id: newDraftRef.id,
        ...newDraftData,
        drafted_at: now,
      };
    }

    return null;
  } catch (error) {
    logError(error, {
      description: "Error fetching draft:",
    });
    return null;
  }
};

export const fetchLatestMessageFromConversation = async (
  conversationId,
  userRef,
) => {
  const conversationRef = doc(collection(db, "conversations"), conversationId);
  const messagesRef = collection(conversationRef, "messages");

  const toDate = (value) =>
    value?.toDate?.() || (value instanceof Date ? value : new Date(0));

  const getFirstMessage = (snap, dateField) => {
    if (snap.empty) return null;

    const messageDoc = snap.docs[0];
    const data = messageDoc.data();

    const createdAt = data?.created_at?.toDate?.() || data?.created_at || null;

    return {
      id: messageDoc.id,
      ...data,
      created_at: createdAt,
      lastMessageDate: toDate(data?.[dateField]),
    };
  };

  const [
    userConversationsSnap,
    userAttachmentsSnap,
    approvedConversationsSnap,
    rejectedConversationsSnap,
  ] = await Promise.all(
    [
      query(
        messagesRef,
        where("sent_by", "==", userRef),
        where("content", "!=", ""),
        orderBy("drafted_at", "desc"),
        limit(1),
      ),

      query(
        messagesRef,
        where("sent_by", "==", userRef),
        where("attachments", "!=", null),
        orderBy("drafted_at", "desc"),
        limit(1),
      ),

      query(
        messagesRef,
        where("status", "==", "approved"),
        orderBy("moderated_at", "desc"),
        limit(1),
      ),

      query(
        messagesRef,
        where("sent_by", "==", userRef),
        where("status", "==", "rejected"),
        orderBy("moderated_at", "desc"),
        limit(1),
      ),
    ].map(getDocs),
  );

  const latestUserMessage = getFirstMessage(
    userConversationsSnap,
    "drafted_at",
  );

  const latestUserAttachmentMessage = getFirstMessage(
    userAttachmentsSnap,
    "drafted_at",
  );

  const latestApprovedMessage = getFirstMessage(
    approvedConversationsSnap,
    "moderated_at",
  );

  const latestRejectedMessage = getFirstMessage(
    rejectedConversationsSnap,
    "moderated_at",
  );

  const latestSentMessage =
    latestApprovedMessage?.sent_by?.id !== userRef?.id
      ? latestApprovedMessage
      : null;

  return [
    latestUserMessage,
    latestUserAttachmentMessage,
    latestSentMessage,
    latestRejectedMessage,
  ]
    .filter(Boolean)
    .reduce(
      (latest, message) =>
        !latest || message.lastMessageDate > latest.lastMessageDate
          ? message
          : latest,
      null,
    );
};

export const getMessageSummary = async (
  message = {},
  conversationId,
  messageId = message.id,
) => {
  const textContent =
    typeof message.content === "string" ? message.content.trim() : "";

  if (textContent) return textContent;

  const attachments = await resolveMessageAttachments({
    conversationId,
    messageId,
    fileNames: getMessageAttachmentFileNames(message),
    includeDownloadUrls: false,
  });
  const attachmentCount = attachments.length;

  if (attachmentCount === 0) return "";

  const uniqueKinds = new Set(
    attachments.map((attachment) => attachment.mediaKind || "file"),
  );

  if (uniqueKinds.size !== 1) {
    return `${attachmentCount} ${attachmentCount === 1 ? "File" : "Files"}`;
  }

  const [mediaKind] = uniqueKinds;

  if (mediaKind === "image") {
    return `${attachmentCount} ${attachmentCount === 1 ? "Photo" : "Photos"}`;
  }

  if (mediaKind === "audio") {
    return `${attachmentCount} ${
      attachmentCount === 1 ? "Voice Message" : "Voice Messages"
    }`;
  }

  if (mediaKind === "video") {
    return `${attachmentCount} ${attachmentCount === 1 ? "Video" : "Videos"}`;
  }

  return `${attachmentCount} ${attachmentCount === 1 ? "File" : "Files"}`;
};

export const fetchRecipients = async (id) => {
  const conversationRef = doc(collection(db, "conversations"), id);
  const conversation = await getDoc(conversationRef);

  const retryFetch = () => setTimeout(() => fetchRecipients(id), DELAY);
  if (!auth.currentUser?.uid) {
    retryFetch();
    return;
  }

  const currentUserUid = auth.currentUser.uid;

  // Reminder links can also point to older chats that store member UIDs directly.
  const recipientIds = conversation.data().members
    .map(member => typeof member === "string" ? member : member?.id)
    .filter(uid => uid && uid !== currentUserUid);
  const members = [];

  for (const uid of recipientIds) {
    const selectedUserDocRef = doc(db, "users", uid);
    const selUser = await getDoc(selectedUserDocRef);
    const userData = selUser.data(); // utility/helper variable

    // Call the only source of profile; protect against unexpected throws
    let pfpUrl = null;
    try {
      pfpUrl = await getUserPfp(uid);
    } catch (error) {
      logError(error, {
        description: `Error fetching profile image for recipient: ${uid}`,
      });
      pfpUrl = null;
    }

    // Push the data; if pfpUrl is null, pfp is null as well; UI should handle the default
    members.push({ ...userData, id: uid, pfp: pfpUrl });
  }
  return members;
};

export const sendNotification = async (conversationId, messageId) => {
  if (!auth.currentUser) {
    throw new Error("User not authenticated.");
  }

  try {
    const idToken = await auth.currentUser.getIdToken();

    const payload = {
      conversationId,
      messageId,
    };
    // Send to notify API with auth header.
    const response = await fetch("/api/notify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(payload),
    });

    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error || "Failed to send notifications.");
    }

    const hasFailedNotifications = result.results?.some(
      (notification) => notification.success === false,
    );

    if (hasFailedNotifications) {
      throw new Error("One or more notifications failed to send.");
    }

    console.log("Notifications sent successfully:", result);

    return result;
  } catch (error) {
    console.error("Error in sendNotification:", error);
    throw error;
  }
};

// Admins can assign children before signup. Restore each verified assignment
// separately so the rules can check its reciprocal reference.
export const createBuddyProfile = async (buddyRef, profile) => {
  const matches = await getDocs(
    query(buddyRef.parent, where("connected_penpals", "array-contains", buddyRef)),
  );
  const children = matches.docs.filter((match) => match.data().user_type === "child");
  const existing = children.length ? (await getDoc(buddyRef)).data() : null;
  if (!existing) {
    await setDoc(buddyRef, {
      ...profile,
      created_at: serverTimestamp(),
      user_type: "international_buddy",
      connected_penpals: [],
      connected_penpals_count: 0,
    });
  }

  for (const child of children) {
    if (existing?.connected_penpals?.some((ref) => ref.path === child.ref.path)) continue;
    await updateDoc(buddyRef, {
      connected_penpals: arrayUnion(child.ref),
      connected_penpals_count: increment(1),
    });
  }
};

const addPeer = (batch, profile, peerRef) => {
  const data = profile.data();
  const links = data.connected_penpals ?? [];
  if (links.some((link) => link.path === peerRef.path)) return;
  if (data.user_type === "child" && (links.length >= 3 || data.connected_penpals_count >= 3)) {
    throw new Error("Child has reached the penpal limit");
  }
  batch.update(profile.ref, {
    connected_penpals: arrayUnion(peerRef),
    connected_penpals_count: links.length + 1,
  });
};

export const createConnection = async (buddyRef, childRef) => {
  try {
    const firestore = buddyRef.firestore;
    const conversations = collection(firestore, "conversations");
    const findChat = (members) => getDocs(
      query(conversations, where("members", "==", members), where("deleted_at", "==", null), limit(1)),
    );
    const [buddy, child, existing] = await Promise.all([
      getDoc(buddyRef),
      getDoc(childRef),
      findChat([buddyRef, childRef]),
    ]);
    if (!child.exists()) throw new Error("Child profile not found");

    // Older conversations may store the members in reverse order.
    const chat = existing.docs[0] ?? (await findChat([childRef, buddyRef])).docs[0];
    const batch = writeBatch(firestore);
    addPeer(batch, child, buddyRef);
    if (buddy.exists()) addPeer(batch, buddy, childRef);

    if (chat) {
      await batch.commit();
      return chat.ref;
    }

    const chatRef = doc(conversations);
    batch.set(chatRef, {
      members: [buddyRef, childRef],
      created_at: serverTimestamp(),
      deleted_at: null,
    });
    const starterRef = doc(collection(chatRef, "messages"));
    const starter = {
      sent_by: buddyRef,
      content: "Please complete your first message here...",
      status: "draft",
      drafted_at: serverTimestamp(),
      attachments: null,
    };

    if (buddyRef.id === auth.currentUser?.uid) {
      // Deployed rules check membership against an already committed conversation.
      await batch.commit();
      await setDoc(starterRef, starter);
    } else {
      // Admins may initialize another user's draft only when creating the chat.
      batch.set(starterRef, starter);
      await batch.commit();
    }
    return chatRef;
  } catch (error) {
    logError(error, { description: "Error creating the connection" });
    throw error;
  }
};
