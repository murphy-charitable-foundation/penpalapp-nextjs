# Application Architecture (short)

## What matters first
- Next.js 13+ App Router.
- Firebase backend (Auth, Firestore, Storage) with security rules in Firestore.
- Vercel hosts the web app (client + server runtime).
- Tailwind CSS.

## Business idea (short)
Connects students with pen pals via a safe, moderated message-style chat.

## Where to look
- Pages: `app/*/page.js`
- Chat: `app/conversation/[id]/page.js`
- Inbox: `app/inbox/page.js`
- Discovery: `app/discovery/page.js`
- API: `app/api/*/route.js`
- Shared UI: `components/general/*`
- Firebase setup: `app/firebaseConfig.js` (client) and `app/firebaseAdmin.js` (server)

## Page pattern (gotcha)
Client pages that use hooks or Firebase must include `'use client'`.

## Data model (chat)
Drafts and submitted messages share the path
`conversations/{conversationId}/messages/{messageId}`. Saving a draft refreshes
`drafted_at`. Submitting it sets `created_at` and changes its status from
`draft` to `pending_review`. When the sender edits a pending message, the
app refreshes `created_at` with server time. The sender stays fixed.

Message `attachments` is either `null` or an array of sanitized file-name strings.
Attachment objects live in Cloud Storage at
`conversations/{conversationId}/messages/{messageId}/{fileName}`. Download URLs,
content types, and byte sizes are resolved from Cloud Storage and are never stored
on the Firestore message.

The conversation composer accepts images, videos, audio files, and PDFs. All
file pickers and file drops use the same selection handler. It checks the first 10 files in
each selection and reports rejections alongside the files it accepts. PDFs and
imported audio are limited to 25 MiB each. Imported audio keeps its original
format. Voice recordings use the existing media compression profile.
Folders and unreadable files are rejected. File drops outside the composer do
not navigate away from the conversation.

Each composer runs up to two attachment uploads at once, including compression.
The uploader reserves the final Storage filename after compression so two videos
that both become MP4 can be saved as separate attachments.

## Analytics & errors (gotcha)
Use helpers in `app/utils/analytics.js` so events go to Firebase Analytics and errors to Sentry.

## Env vars (gotcha)
Secrets live only in Vercel. Client Firebase config is currently hardcoded; server credentials still require env vars for local runs.

See [DEPLOYMENT.md](./DEPLOYMENT.md) for CI/CD details.
