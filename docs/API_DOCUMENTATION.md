# Blink API

Base URL: `NEXT_PUBLIC_API_URL` (default `http://localhost:5001/api`). All routes except register, login and Google sign-in need `Authorization: Bearer <token>`. Responses are JSON with `success` and, on failure, `message`. Status codes: 400 validation, 401 auth, 404 not found or not a member, 409 conflict, 413 body too large, 429 rate limited.

Non-members get **404**, not 403, for conversations and messages, so IDs cannot be probed.

## Auth
| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/auth/register` | `name, username (3-30, a-z0-9_), email, password (8+, letter and number)` | 10 per hour per IP |
| POST | `/auth/login` | `email, password` | 10 per 15 min per IP and email. Bot accounts cannot log in. |
| POST | `/auth/google` | `idToken` | 503 if `GOOGLE_CLIENT_ID` is not set |
| POST | `/auth/logout` | | Stateless for now; client discards token |
| GET | `/auth/me` | | |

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
