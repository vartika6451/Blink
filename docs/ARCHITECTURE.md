# Blink Architecture

Two parts: the current system (as read from code on 2026-11-29) and the target design the roadmap builds toward.

## 1. Current system

```
Browser (Next.js 16, App Router, JS)
  ├─ REST (axios, Bearer JWT from localStorage) ──► Express 5  /api/auth /users /chat /cards
  └─ WebSocket ws://localhost:5001?token=JWT ─────► ws server on the same HTTP server
                                                       │
                          in-memory Map<userId, ws>    │  Prisma 6
                          setInterval(10s) scheduler ──┴──► PostgreSQL
                          Gemini (optional, HTTP)
```

### Server layout (`server/`)

| Path | Role |
|---|---|
| `server.js` | Builds Express app, mounts routes, starts HTTP and WebSocket server and the scheduler. |
| `routes/*.js` | Four routers, all behind `protect` except register, login, google, logout. |
| `controllers/*.js` | Handlers query Prisma directly. No service layer, no validation layer. |
| `middleware/authMiddleware.js` | Verifies Bearer JWT, loads the user. |
| `socket/socketHandler.js` | Connection auth, `SEND_MESSAGE`, broadcast helpers, bot replies, emotion broadcast. |
| `utils/emotionClassifier.js` | Local keyword classifier and Gemini call. |
| `utils/scheduler.js` | Polls for due scheduled messages and calls. |
| `prisma/schema.prisma` | `User`, `Conversation`, `ConversationParticipant`, `Message`, `ScheduledMessage`, `ScheduledCall`. |

### Data model today

`User 1─* ConversationParticipant *─1 Conversation 1─* Message`, plus `ScheduledMessage` and `ScheduledCall` each pointing at a user and a conversation. All foreign keys cascade on delete. Primary keys are UUID strings.

### Message flow today

1. Client sends `SEND_MESSAGE` over the socket (or `POST /api/chat/message`).
2. Server inserts the `Message` and loads participants in parallel.
3. Server pushes `NEW_MESSAGE` to each participant's single socket.
4. Server recomputes emotion from the last 15 messages and pushes `EMOTION_UPDATE`.
5. If a participant is a bot, the server generates a reply after 1.5 s and repeats steps 2 to 4.

There is no acknowledgement to the sender, no idempotency key, no delivery state.

### Client layout (`client/src/`)

Next.js App Router with a `(dashboard)` group (`chat`, `friends`, `cards`, `profile`, `settings`) and public `login`, `signup`, landing. State lives in `AuthContext`, `ThemeContext` and large page components (`chat/page.jsx` is 1,303 lines). Theme and auth data persist in `localStorage`.

## 2. Target design (modular monolith)

Keep one deployable backend. Do not split services (no measured need).

```
Next.js (Vercel)  ──HTTPS──►  API + WS server (Node, long-running host)  ──► PostgreSQL (managed)
                                 │   ├─ modules: auth, users, social, chat, media, ai, calls, notifications, scheduling
                                 │   ├─ Socket.IO or ws + Redis adapter (fan-out, presence)
                                 │   └─ BullMQ workers (scheduled messages, reminders)  ──► Redis
                                 ├─► Object storage (private bucket, signed URLs)
                                 ├─► Gemini (opt-in, server-side only)
                                 └─► TURN (coturn or provider) with short-lived credentials
```

The WebSocket server and workers need a long-running process. Vercel hosts only the Next.js client.

### Backend module rules

- `routes` parse and validate (Zod) and call `services`.
- `services` hold business rules and authorization (`requireMembership`, `requireRole`) and run Prisma transactions.
- `realtime` publishes events to Redis channels keyed by user ID; each instance forwards to its local sockets.
- One `createMessage` service is the only writer of `Message` rows, used by REST, socket, scheduler and bots.

### Schema direction

Evolve the existing six tables instead of replacing them. Migrations are additive first; no data is dropped.

| Step | Change |
|---|---|
| 1 | Baseline migration of the current schema. |
| 2 | `ConversationParticipant` becomes `ConversationMember` via rename (keeps rows): add `role`, `lastReadMessageId`, `mutedUntil`, `archivedAt`. `Conversation` gains `type` (DIRECT/GROUP), `directKey` (unique, sorted user pair). |
| 3 | `Message` gains `clientId` (unique with `senderId`), `editedAt`, `deletedAt`, `replyToId`, `kind`. Index `(conversationId, createdAt, id)`. |
| 4 | New tables as features land: `Session`, `FriendRequest`, `Friendship`, `UserBlock`, `MessageAttachment`, `MessageReaction`, `Notification`, `UserSettings`, `Call`, `CallParticipant`. |
| 5 | `ScheduledMessage` gains `status`, `attempts`, `jobId`, `deliveredMessageId`; `isSent` is kept until the code no longer reads it. |

Entities in the brief that have no current feature (Story, Poll, Group invitations, AuditLog and others) are added only with their feature, not up front.

### Realtime protocol (target)

Every client event carries a `clientId`; the server replies `ACK {clientId, messageId, createdAt}`. Reconnect sends `SYNC {since}` and the server returns missed events from the database. Auth uses a one-time ticket obtained over REST. Events are validated by schema and authorized by membership before any side effect.

### AI privacy model

Default is the local classifier. Sending text to Gemini requires a per-user `aiConsent` flag (stored in `UserSettings`) that the user sets in AI settings with a plain-language notice. Only the requesting user's consent applies to features they trigger; a conversation is sent to a third party only if every member opted in for that feature. Quotas are per user per day.

## 3. Constraints that shape delivery

- Registry access is blocked in the current sandbox; the code can be written and syntax-checked but not built or tested here.
- PostgreSQL and Redis are not available in the sandbox. Migrations and integration tests must run in the owner's environment or CI.

## 4. Current state (updated)

Sections 1 and 2 describe the system as audited and the original target. The target has since been largely built as a modular monolith. In `server/`:

| Folder | Role |
|---|---|
| `routes/`, `controllers/` | HTTP surface; thin, validate and delegate |
| `services/` | Business rules and authorization (`access`, `messageService`, `friendService`, `groupService`, `callService`, `attachmentService`, `storyService`, `pollService`, `sessionService`, ...) |
| `socket/` | WebSocket server (`socketHandler.js`) and the in-process connection registry |
| `utils/` | Pure helpers (validation, rules, signing, file types, search parsing), fully unit tested |
| `middleware/` | Auth, rate limiting, security headers |
| `prisma/` | Schema and migrations |
| `tests/`, `tests-integration/` | Unit tests with in-memory stand-ins, and API tests against real PostgreSQL |

Not built: Redis adapter and presence, BullMQ (a database-polling scheduler with atomic claims is used instead), email flows, TypeScript, structured logging. These come first before running several API instances.
