# Changelog

## Unreleased

### Security
- Every conversation read or write (REST and WebSocket) now requires membership. Non-members get 404.
- Scheduled messages and calls can only be listed, cancelled or created by authorized users; a scheduled message is visible only to its author until delivered.
- Seeded bot accounts can no longer log in. Re-running `npm run seed` rotates their old known password.
- Google sign-in fails closed without `GOOGLE_CLIENT_ID` and checks audience, issuer, expiry and `email_verified`.
- Server refuses to start with a missing, short or placeholder `JWT_SECRET`.
- CORS and WebSocket upgrades use an explicit origin allow-list (`CORS_ORIGINS`).
- Added security headers, request body limit (100 KB), rate limits (login, register, Google, messages, scheduling), WebSocket payload limit, heartbeat, connection caps and per-socket event limit.
- Request validation for registration, login, profile, messages, scheduling. Profile images accept https URLs or PNG/JPEG/WebP/GIF data URLs only.
- Gemini key is sent in a header. Cloud mood classification is off unless `ALLOW_CLOUD_AI_CLASSIFICATION=true`. Bot replies are capped per user.
- Removed token, email and message-text logging.

### Fixed
- Multiple tabs per user no longer break WebSocket delivery.
- Scheduler claims items atomically; no duplicate delivery across ticks or instances.
- Duplicate registration race returns 409 instead of 500.

### Changed
- Fake "connected" call UI removed; the app states that live calls are not available yet.
- Scheduled-call start now posts a reminder instead of an invitation to a call that cannot be joined.
- `client/.next`, Vite leftovers and the unused root `package.json` removed from git.
- New env files: `server/.env.example` (rewritten), `client/.env.example`.
- Added `/healthz`, `/readyz`, graceful shutdown.

### Added (stories)
- Photo and video stories that expire after 24 hours, shown to all friends or selected friends, with a story viewer, view counts, a viewers list for the author, and delete. New Stories page and sidebar link. Story media follows the same private-storage rules as attachments.

### Added (polls)
- Create polls in any chat (2 to 6 options, optional multiple choice). Live results with who voted, change or withdraw your vote, creator can close the poll.

### Added (drafts)
- Unsent text is kept per conversation in this browser, restored when you return, and shown as "Draft:" in the chat list. Drafts are never sent to the server, expire after 14 days, and are cleared on logout.

### Added (disappearing messages)
- Per-chat timer (1 hour, 1 day, 7 days). New messages are permanently deleted for everyone when it runs out, files included. A timer button in the chat header controls it; messages show a timer marker.

### Added (message actions)
- Pin messages (shared, up to 5 per chat; admins only in groups) with a pinned bar, star messages (private) with a Starred list, forward text messages to up to 5 chats (labelled "Forwarded"), and copy message text.

### Changed (settings now do what they say)
- Privacy settings are real and enforced on the server: read receipts, online status, appear in search.
- Removed controls that did nothing: the fake "Desktop Push Notifications" and "Discoverable via email" toggles and the "Save Settings" button (theme and other settings apply immediately).
- Profile page: removed the hard-coded location and "Member since July 2026"; shows the real join date. The Friends count is now real friendships (it used to be the number of conversations).

### Added (attachments)
- Send images, videos, audio, PDFs and voice messages (up to 5 per message) with upload progress, drag and drop, and a Shared media gallery per conversation.
- Server-side type detection from file bytes, per-kind size limits, random storage keys, private storage, 5-minute signed links, optional ClamAV scanning, cleanup of unsent uploads, files deleted with their message. Local-disk and S3-compatible (S3, R2, MinIO) storage drivers.

### Added (sessions and token security)
- Short-lived (15 min) access tokens plus single-use rotating refresh tokens in an `HttpOnly` cookie, hashed at rest, with replay detection that revokes the session.
- Real logout (the server ends the session), "sign out of all devices", and a Devices & Sessions list with per-device sign-out. Revoking a session closes its WebSockets.
- The access token is kept in memory only; nothing sensitive is in `localStorage` any more.
- CORS now allows credentials for the explicit origin list. Cookie endpoints require a custom header and trusted Origin (CSRF defence).
- **Breaking:** old tokens have no session and are rejected once. Everyone signs in again after deploy.

### Added (search)
- Message search with natural-language filters ("invoice from sam last week"): keywords, sender, date ranges in the user's time zone, optional single-chat scope, pagination, and a visible "searching for" explanation. Results can only come from the caller's own conversations.

### Added (calls)
- Real one-to-one audio and video calls over WebRTC with WebSocket signalling: ring, accept, decline, cancel, hang up, mute, camera, screen share, device selection, duration, missed-call notifications, call history API, ICE restart on failure. Short-lived TURN credentials (secret stays on the server).
- One shared WebSocket for the whole dashboard (`SocketContext`), so calls and notifications work on every page. The chat page now subscribes to it.
- Removed the leftover mock call overlay code. The "scheduled call" reminder flow is unchanged and still only a reminder.

### Added (groups)
- Group chats of 3 to 50 people with owner, admin and member roles. Create from friends, rename, add and remove members, promote admins, transfer ownership, leave. Last person out deletes the group.
- Groups reuse messaging, reactions, replies, read tracking, unread counts and the AI assistant. Group messages show sender names.
- Fix: a two-person group is never confused with a direct chat; removed members stop being able to send immediately.

### Added (AI assistant)
- Opt-in AI assistant: summarize, action items, key information, suggested replies, explain, translate, grammar fix, professional and casual rewrite. Results are labelled AI-generated and are never sent as messages automatically.
- Consent model: nothing leaves the server without the requester's consent; reading a conversation needs every human member's consent. Rate limits per user.
- Settings: "AI Assistant & Privacy" switch. The dead "info" button in the chat header became the AI button.

### Added (notifications)
- In-app notifications for friend requests, accepted requests, delivered scheduled messages and call reminders. Bell with unread badge, `/notifications` page with history, mark read / mark all read, per-type preferences.
- Notification text never includes message content. Browser push is not implemented.

### Added (friends and blocks)
- Friend requests (send, accept, decline, cancel), friendships, remove friend, block and unblock. Friends page now uses real data (random mutual counts removed).
- Blocks hide users from search and close direct conversations between the two users, over REST and WebSocket.
- User search requires 2+ characters in the Add Friend dialog and reports each result's relationship.

### Added (messaging core)
- Message idempotency keys (`clientId`), server ACK, safe retry. Failed messages show "Not sent" with Retry.
- Edit, delete (soft), reply, emoji reactions, typing indicator, read receipts ("Seen"), real unread counts.
- Cursor pagination and "Load earlier messages".
- WebSocket reconnect with backoff, recovery through `GET /chat/sync`, automatic re-send of unacknowledged messages.
- Migrations: baseline and `messaging_core` (not yet executed, see `docs/DATABASE_SCHEMA.md`).
- Docs: API, database, testing.

### Added
- Server unit tests (`npm test` in `server/`, Node built-in runner).
