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

## Delivery coordination

`dormantReminderDeliveries` is an Admin SDK journal. Its document key is the
SHA-256 hash of the conversation ID plus the reminder type (`user` or `admin`).
Each claim transaction rechecks the conversation's current eligibility before
recording `sending`. SMTP runs outside the transaction so Firestore transaction
retries cannot resend the message. Member reminders use BCC to hide participants'
email addresses from each other. The administrator receives a separate, direct email.

| State | Meaning | Automatic retry |
| --- | --- | --- |
| `sending` | A process claimed delivery; completion has not been recorded | After the 5-minute lease, the next run uses the remaining attempt |
| `retryable` | SMTP explicitly rejected delivery or failed before sending | On the next run, only recipients without recorded acceptance |
| `uncertain` | SMTP may have accepted delivery but acknowledgment is incomplete | After 14 days, on the next run |
| `sent` | All intended recipients were accepted by SMTP | After the normal reminder interval |

The journal stores accepted recipient hashes, timestamps, and coordination
metadata; it does not store email bodies or raw recipient addresses. Successful
completion updates both the journal and the conversation's `*_reminded_at` in
one transaction. A partially rejected email can retry its remaining recipients
without resending to those already accepted, for the same latest message.

SMTP acceptance does not guarantee inbox delivery. We accept a risk of duplicate
email when the server accepts a message but the acknowledgment or Firestore
write fails. To reduce missed reminders, the helper records confirmed recipients
and immediately retries only the ambiguous recipients once. If the second
attempt is still ambiguous, it records `uncertain` and waits at least 14 days.
Confirmed recipients are skipped on subsequent retries for the same reminder.
The journal tracks each uncertain recipient’s
deadline by address hash. When a batch contains both a definite rejection and
an uncertain outcome, it stays `retryable` for the rejected recipient. Retrying
that recipient preserves the other recipient’s original deadline. The 14-day
hold makes a recipient eligible on the next scan at or after that deadline.

A `sending` claim has a 5-minute lease. The next endpoint run after the lease
uses the remaining attempt. If the second attempt was already started when the
process stopped, the claim becomes `uncertain` and receives the 14-day retry delay.
The SMTP transport timeouts are 30 seconds. Explicitly known pre-send failures and
SMTP rejections remain `retryable` on the next run.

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
