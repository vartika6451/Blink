# Blink API

Base URL: `NEXT_PUBLIC_API_URL` (default `http://localhost:5001/api`). All routes except register, login and Google sign-in need `Authorization: Bearer <token>`. Responses are JSON with `success` and, on failure, `message`. Status codes: 400 validation, 401 auth, 404 not found or not a member, 409 conflict, 413 body too large, 429 rate limited.

Non-members get **404**, not 403, for conversations and messages, so IDs cannot be probed.

## Auth
| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/auth/register` | `name, username (3-30, a-z0-9_), email, password (8+, letter and number)` | 10 per hour per IP |
| POST | `/auth/login` | `email, password` | 10 per 15 min per IP and email. Bot accounts cannot log in. |
| POST | `/auth/google` | `idToken` | 503 if `GOOGLE_CLIENT_ID` is not set |
| POST | `/auth/refresh` | refresh cookie | Rotates the refresh token and returns `{token, user}`. Needs header `X-Requested-With: blink` and an allowed `Origin`. 409 `REFRESH_IN_PROGRESS` means another tab just rotated it: retry after a moment |
| POST | `/auth/logout` | refresh cookie | Revokes this device's session and clears the cookie |
| POST | `/auth/logout-all` | bearer | Revokes every session and closes every socket of the user |
| GET | `/auth/sessions` | bearer | Active devices (`device`, `ip`, `lastUsedAt`, `current`) |
| DELETE | `/auth/sessions/:id` | bearer | Sign out one of your own devices (404 for anyone else's) |
| GET | `/auth/me` | | |

Login, register and Google sign-in return a short-lived (15 min) access `token` in the body and set the refresh token as an `HttpOnly` cookie (`blink_rt`, path `/api/auth`, 30 days, sliding). Refresh tokens are single use. Presenting one that was already rotated, after a 10 second grace window, revokes the whole session (stolen-token replay). Access tokens carry the session id, so revoking a session stops it immediately, including its WebSocket connections (close code 4001). The server stores only a SHA-256 hash of each refresh token.

## Users
`GET /users/search?q=`, `GET /users/profile/:userId`, `PUT /users/profile` (name, bio ≤280, username, profileImage), `GET /users/activities`.

## Chat
| Method | Path | Notes |
|---|---|---|
| GET | `/chat/conversations` | Includes `unread` and `peerLastReadAt` |
| GET | `/chat/messages/:conversationId?limit=50&cursor=` | Max 100. Returns `messages` (ascending) and `nextCursor` (null when no older messages) |
| POST | `/chat/message` | `{conversationId \| recipientId, text (≤4000), clientId?, replyToId?}`. With `clientId`, a retry returns the original message (`duplicate: true`) and does not broadcast again. 60/min |
| PATCH | `/chat/message/:messageId` | `{text}`. Author only |
| DELETE | `/chat/message/:messageId` | Author only. Soft delete, text erased |
| POST | `/chat/message/:messageId/reactions` | `{emoji}`. Toggles |
| POST | `/chat/conversation/:conversationId/read` | Sets last-read time |
| GET | `/chat/sync?since=ISO` | Messages created, edited or deleted since then (max 7 days back, 500 items, `truncated` flag) |
| GET | `/chat/conversation/:conversationId/emotion` | |
| POST/GET/DELETE | `/chat/scheduled-messages`, `/chat/scheduled-calls` | Authors only; scheduled message list is private to its author |

Message object: `id, conversationId, senderId, text, createdAt, editedAt, deleted, clientId, sender, replyTo{id,senderId,senderName,text,deleted}, reactions[{emoji,userIds}]`.

## Friends and blocks
| Method | Path | Notes |
|---|---|---|
| GET | `/friends` | Friends with `status` online/offline |
| GET | `/friends/requests` | `{incoming, outgoing}` pending requests |
| POST | `/friends/requests` | `{userId}`. 30/hour. If that user already asked you, their request is accepted instead (`status: "ACCEPTED"`) |
| POST | `/friends/requests/:id/accept` / `/decline` | Receiver only. The sender is not told about declines |
| DELETE | `/friends/requests/:id` | Sender cancels a pending request |
| DELETE | `/friends/:userId` | Remove a friend |
| GET / POST / DELETE | `/friends/blocked`, `/friends/blocks`, `/friends/blocks/:userId` | Blocking removes the friendship and pending requests |

Blocked users cannot see each other in search, send requests, or message each other in a direct conversation (403). Blocked or unknown users both return 404. Bot accounts cannot receive friend requests. Friendship is not required to start a direct chat; only a block prevents it.

`GET /users/search?q=` now returns `relationship` (`none`, `friend`, `request_sent`, `request_received`), `requestId` when relevant, and `isBot`. Users who blocked you, or whom you blocked, are omitted.

Realtime events to the recipient: `FRIEND_REQUEST`, `FRIEND_REQUEST_ACCEPTED`.

## Stories
| Method | Path | Notes |
|---|---|---|
| POST | `/stories` | `{attachmentId, caption?, audience: "FRIENDS"\|"SELECTED", userIds?}`. The media is an image or video you uploaded with `POST /attachments` and have not sent. Max 30 active stories. 40/hour |
| GET | `/stories` | `{feed, viewCounts}`. Stories you may see, grouped by author: your own row first, then people with unseen stories. Each story has `media`, `caption`, `viewed`, `expiresAt` |
| POST | `/stories/:id/view` | Counts your view once (never for the author) |
| GET | `/stories/:id/viewers` | Author only |
| DELETE | `/stories/:id` | Author only; deletes the media file |

Visibility: the author, plus friends (all friends, or only the selected ones) for 24 hours. Strangers, blocked users and former friends get 404, also when requesting the media link (`/attachments/:id/url`). Expired stories and their files are deleted by the 10-second background sweep. Not included: story reactions or replies, story notifications, viewing history for viewers.

## Polls
| Method | Path | Notes |
|---|---|---|
| POST | `/chat/poll` | `{conversationId, question (1-200), options (2-6, each 1-80, distinct), multiple?, clientId?}`. Posts a message that carries the poll |
| POST | `/chat/poll/:pollId/vote` | `{optionIds}`: replaces your choices; `[]` withdraws. One option unless `multiple`. 409 when closed |
| POST | `/chat/poll/:pollId/close` | Only the poll's creator |

Messages carry `poll: {id, question, multiple, closed, options: [{id, text, userIds}]}`. Votes are public to the conversation (not anonymous). Event: `POLL_UPDATED {conversationId, messageId, poll}`. Polls are not editable and cannot be forwarded.

## Disappearing messages
`PUT /chat/conversation/:id/disappearing` with `{seconds: null | 3600 | 86400 | 604800}`. Direct chats: either person. Groups: owner or admin. Event: `CONVERSATION_SETTINGS`. The conversation list returns `disappearAfterSeconds`; messages carry `expiresAt`.

Only messages sent after the timer is turned on expire; the timer starts at send time. A sweep that runs every 10 seconds permanently deletes expired messages (and their files, reactions, pins and stars) and emits `MESSAGES_EXPIRED {conversationId, messageIds}`. History, sync, search, unread counts and the chat list also hide expired messages immediately, so a late sweep (for example after a restart) does not show them. Pinned, media and starred lists, and AI features, rely on the sweep, so an expired message can appear there for up to about 10 seconds. Scheduled-call reminder messages created by the scheduler do not expire.

Limits: it cannot stop someone copying or screenshotting a message, and forwarded copies take the timer of the chat they are forwarded to.

## Pin, star, forward
| Method | Path | Notes |
|---|---|---|
| POST | `/chat/message/:id/pin` | `{pinned: boolean}`. Shared with the conversation (`PIN_UPDATED` event). Direct chats: either person. Groups: owner or admin. Max 5 pins per conversation |
| GET | `/chat/conversation/:id/pins` | Pinned messages, newest pin first |
| POST | `/chat/message/:id/star` | `{starred: boolean}`. Private to you |
| GET | `/chat/starred?limit=&cursor=` | Your starred messages, only from conversations you are still in |
| POST | `/chat/message/:id/forward` | `{conversationIds: [1..5]}`. Text messages only. All targets are checked before anything is sent. Copies are labelled `forwarded: true` and sent as the forwarder |

`GET /chat/messages/:id` also returns `starredIds` for the page. Forwarding copies text only; attachments are not forwarded yet.

## Privacy settings
`GET /settings/privacy` and `PUT /settings/privacy` with `{privacy: {readReceipts?, showOnline?, searchable?}}` (booleans, all default true).
- `readReceipts` off: your reads are not broadcast, and you stop seeing others' read times (the "Seen" marker needs both people to share). Your own unread counts still work.
- `showOnline` off: contacts see you as offline in chat lists and the friends list.
- `searchable` off: you are omitted from `/users/search`. Existing friends and conversations are unaffected. Not hidden from: people who already share a conversation with you.

## Attachments
| Method | Path | Notes |
|---|---|---|
| POST | `/attachments` | Raw file body. Returns `{attachment: {id, kind, mime, size, name}}`. 60/hour. See `docs/UPLOADS.md` |
| DELETE | `/attachments/:id` | Remove your own unsent upload |
| GET | `/attachments/:id/url` | `{url, expiresAt, ...}`. Link valid 5 minutes. Uploader (while unsent) or conversation members only; otherwise 404 |
| GET | `/chat/conversation/:id/media?kind=IMAGE\|VIDEO\|AUDIO\|DOCUMENT&cursor=&limit=` | Shared media gallery (members only) |
| GET | `/files/:id?exp=&sig=` | Signed file link for the local storage driver (no bearer token) |

Send with `attachmentIds` (up to 5 distinct ids) on `POST /chat/message` or the `SEND_MESSAGE` socket event. Text may be empty when attachments are present. Messages carry `attachments: [{id, kind, mime, size, name}]` (never storage keys or links).

## Message search
`GET /chat/search?q=&conversationId=&tz=&limit=&cursor=` (30/min). `q` is 2 to 200 characters of everyday text. The server extracts: a time range (`today`, `yesterday`, `this week`, `last week`, `this month`, `last month`, `last N days`, `in March [2025]`), a sender (`from sam`, `from me`), and up to 6 keywords that must all appear (case-insensitive, exact words, not synonyms). `tz` is the browser's `Date#getTimezoneOffset()` so "today" matches the user's day. Returns `{query: {keywords, description}, results: [{message, conversation: {id, name, isGroup}}], nextCursor}`.

Security: the membership condition is part of the database query, so only conversations the caller belongs to can match. `conversationId` must be one of them (404 otherwise). Deleted messages are never returned. Interpretation runs on the server with no AI call, so no query text or message text leaves the server for this feature.

Not included: semantic ("by meaning") search, searching attachments (file uploads are not built yet), search inside a group's message history before the user joined (members can see all group history today). Matching uses `ILIKE` over the caller's conversations, which is fine for personal data volumes; a `pg_trgm` index would be the next step for very large histories. `%` and `_` typed by a user may act as wildcards.

## Groups
| Method | Path | Who |
|---|---|---|
| POST | `/groups` | `{title, description?, memberIds}`. Needs 3 to 50 people including you; every member must be your friend. 20/hour |
| GET | `/groups/:id` | Members. Returns `myRole` and members with roles |
| PATCH | `/groups/:id` | Owner or admin: `{title?, description?}` |
| POST | `/groups/:id/members` | Owner or admin: `{userIds}`. Must be friends of the person adding. New members can read earlier messages |
| DELETE | `/groups/:id/members/:userId` | Owner removes anyone except themselves; admin removes members only |
| PUT | `/groups/:id/members/:userId/role` | Owner: `{role: "ADMIN" \| "MEMBER"}` |
| POST | `/groups/:id/transfer` | Owner: `{userId}`; the old owner becomes admin |
| POST | `/groups/:id/leave` | Any member. If the owner leaves, the earliest admin (else earliest member) becomes owner. The last person out deletes the group |

Direct-chat endpoints (`/chat/message`, history, reactions, read, AI) work unchanged in groups. Non-members and direct conversations get 404 on all `/groups` routes. `GET /chat/conversations` returns groups with `isGroup: true`, `memberCount`, and the group name in `user.name`. Block rules apply to direct chats only. Events: `GROUP_UPDATED`, `GROUP_REMOVED`, and a `GROUP_ADDED` notification.

Not built: invitation links, announcements, group images, per-group permissions, hiding history from new members.

## Calls
`GET /calls/ice-servers` returns `{iceServers, turnConfigured}` with per-user, one-hour TURN credentials (never cached). `GET /calls/history?limit=&cursor=` returns `{calls, nextCursor}` with `type`, `status`, `direction`, `peer`, `durationSeconds`. Signalling happens over the WebSocket, see `docs/CALLING.md`.

## Notifications
| Method | Path | Notes |
|---|---|---|
| GET | `/notifications?limit=&cursor=&unread=true` | Newest first. Returns `notifications`, `nextCursor`, `unreadCount` |
| GET | `/notifications/unread-count` | |
| POST | `/notifications/:id/read` | Owner only; idempotent |
| POST | `/notifications/read-all` | |
| GET / PUT | `/notifications/preferences` | `{preferences: {FRIEND_REQUEST: false, ...}}`. Known types only; missing means enabled |

Types: `FRIEND_REQUEST`, `FRIEND_REQUEST_ACCEPTED`, `SCHEDULED_MESSAGE_SENT`, `CALL_REMINDER`. Notifications never contain message text. A disabled type is not stored or sent. Realtime: `NOTIFICATION` event to open sockets. The bell polls the unread count every 30 s. Browser push is not implemented (needs the `web-push` package and VAPID keys). New-message, mention, group and story notifications are not implemented because those features do not exist yet.

The earlier `FRIEND_REQUEST` and `FRIEND_REQUEST_ACCEPTED` socket events are replaced by `NOTIFICATION`.

## AI assistant
| Method | Path | Notes |
|---|---|---|
| GET | `/ai/status` | `{aiConsent, aiConsentAt, configured}` (`configured` = server has `GEMINI_API_KEY`) |
| PUT | `/ai/settings` | `{aiConsent: boolean}` |
| POST | `/ai/assist` | `{feature, conversationId?, messageId?, text?, language?}`. 6/min and 40/hour per user |

Features: `summarize`, `action_items`, `key_info`, `suggest_replies` (conversation); `explain`, `translate` with `messageId` (message); `grammar`, `rewrite_professional`, `rewrite_casual`, `translate` with `text`+`language` (draft, max 2000 chars). Responses always carry `ai: true` with `text` or `suggestions`.

Privacy rules, enforced on the server:
- Nothing is sent to Gemini unless the requester has `aiConsent`.
- Conversation and message features also need `aiConsent` from every other non-bot member (403 otherwise). Draft features need only the requester.
- Non-members get 404. Message text is never logged.
- Conversation text goes to the model as data inside `<conversation>` tags with control characters, newlines and closing tags removed, plus a system instruction to ignore instructions inside it. This reduces prompt injection; it cannot eliminate it, so output is shown as text only and labelled AI-generated.
- 503 when `GEMINI_API_KEY` is missing; 502 when Gemini fails.

## Health
`GET /healthz` (process up), `GET /readyz` (database reachable).

## WebSocket
Connect to `NEXT_PUBLIC_WS_URL?token=<jwt>`. The upgrade is rejected with 401, 403 (origin not in `CORS_ORIGINS`), 429 (more than 5 sockets for the user) or 503 (server full). Max frame 16 KB. 30 events per 10 s per socket. Server pings every 30 s.

Client to server:
| Type | Payload |
|---|---|
| `SEND_MESSAGE` | `{conversationId, text, clientId, replyToId?}` |
| `TYPING` | `{conversationId, isTyping}` |
| `MARK_READ` | `{conversationId}` |

Server to client: `WELCOME`, `ACK {clientId, message, duplicate}`, `ERROR {code, message, clientId?}`, `NEW_MESSAGE`, `MESSAGE_UPDATED`, `MESSAGE_DELETED`, `REACTION_UPDATED {conversationId, messageId, reactions}`, `TYPING {conversationId, userId, isTyping}`, `READ {conversationId, userId, lastReadAt}`, `EMOTION_UPDATE`, `CALL_STARTED` (scheduled-call reminder only).

Recovery: after reconnecting the client calls `GET /chat/sync` and re-sends unacknowledged messages with the same `clientId`.
