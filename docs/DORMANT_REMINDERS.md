# Dormant conversation reminders

Opening the admin page as an authenticated administrator triggers a browser
worker that calls `POST /api/dormantConversation` when a scan is due. User
reminders become due after 14 days and administrator reminders after 28 days,
measured from the later of the latest message and the last successful reminder
of that type. Eligibility depends on inactivity, regardless of read status.
Deleted conversations are excluded.

The endpoint returns `successEmails`, `failedEmails`, `skippedEmails` and
`deferredEmails`. It skips reminders that are no longer due. If only recipients
on hold remain after a retry, the API reports the reminder as deferred.

| Result | HTTP status | Earliest next scan in the same browser |
| --- | --- | --- |
| Complete, including no work due | 200 | 24 hours after completion |
| Deferred work without failures | 200 | 1 hour after the attempt |
| Any failure, including a concurrent send | 500 | 1 hour after the attempt |

Only complete batches return `success: true` and update
`dormantConversationLiveSuccess.v1`. A deferred scan leaves each recipient's
retry deadline intact. These intervals govern when an admin visit can trigger
a scan. There is no scheduled background job. Successful reminders in mixed
batches still contribute category-only analytics events.

## Email links

Member and administrator reminders link to `/conversation/<id>` in both HTML
and plain text. Like other protected pages, the conversation survives sign-in,
account selection and password reset through the `returnTo` parameter.
The app only accepts known internal page routes and still checks permissions.
Ordinary admin sign-in without a destination opens `/admin`.

Participants use the normal conversation view. An administrator opening
another active conversation gets a read-only view of approved, pending and
rejected messages. It skips drafts and leaves unread flags unchanged.
Other accounts can switch profiles or return to their inbox.

Links and the logo default to `https://penpal.murphycharity.org`. For a separate
deployment, set `NEXT_PUBLIC_BASE_URL` to its HTTPS origin before building.
Use an origin without a path, credentials, query or fragment. A loopback URL
is accepted only with a loopback SMTP host for local capture. Invalid settings
return `invalid-reminder-origin` before a delivery is claimed or sent.

## Delivery coordination

`dormantReminderDeliveries` is an Admin SDK journal. Its document key is the
SHA-256 hash of the conversation ID plus the reminder type (`user` or `admin`).
Each claim transaction rechecks the conversation's current eligibility before
recording `sending`. SMTP runs outside the transaction so Firestore transaction
retries cannot resend the message. Member reminders use BCC to hide participants'
email addresses from each other. The administrator receives a separate, direct email.

| State | Meaning | Eligibility on an admin scan |
| --- | --- | --- |
| `sending` | A process claimed delivery | Wait for the 5-minute lease to expire, then treat interrupted recipients as uncertain |
| `retryable` | At least one recipient had a definite failure | Retry only recipients whose delivery definitely failed or whose hold has expired |
| `uncertain` | SMTP may have accepted delivery but confirmation is missing | First eligible scan after a 14-day hold |
| `sent` | All intended recipients were accepted by SMTP | After the normal reminder interval |

Each scan makes at most one SMTP attempt per conversation and reminder type.
The journal tracks recipient hashes and deadlines without storing email bodies
or raw addresses. Confirmed recipients stay excluded from retries for that
reminder. Once SMTP accepts all recipients, one transaction updates the journal
and the conversation's `*_reminded_at`.

A lost reply can mean the server already accepted the email. To reduce duplicates,
wait 14 days before trying that recipient again. An explicit rejection or a known
failure before sending can be retried on the next scan, independently of another
recipient's hold. SMTP acceptance alone cannot guarantee inbox delivery.

If a process stops before recording the result, the next scan after the
five-minute lease applies the same 14-day hold to the interrupted recipients.
The deadline is measured from the original attempt. If its timestamp is missing,
the first scan that finds the interrupted send records a deadline once. A later
scan never extends an existing hold just because the admin opened the page.

## Access and validation

The reminder API uses the Admin SDK to access the delivery journal.
Keep journal entries inaccessible to all clients, including signed-in app admins.

Run `npm test` to execute the production worker, result handler,
delivery helper, API route, storage wrapper, and content-report tests. This command
includes both `.test.js` and `.test.mjs` files and is used by the Node 22 CI job.
Tests replace external boundaries with controlled fakes; they send no real
emails or analytics events. Delivery tests cover concurrent claims, transaction
retries, partial recipient acceptance, and failure after SMTP acceptance.

Reminder delivery errors are recorded in server logs. The reminder API does not
depend on server-side GA delivery.
