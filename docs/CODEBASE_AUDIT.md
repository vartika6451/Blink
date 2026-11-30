# Blink Codebase Audit

Audit date: 2026-11-29. Branch: `main` (HEAD `d471cf9`). Scope: every file under `server/` and the client pages, components, contexts and `utils/api.js`.

Every finding below comes from reading the cited file. Status is `Open` unless stated. Nothing has been fixed yet.

## 1. What exists and what works

| Area | Reality (verified by reading code) |
|---|---|
| Stack | Express 5, `ws`, Prisma 6 + PostgreSQL, Next.js 16 App Router (JavaScript, not TypeScript), Tailwind v4, Framer Motion. |
| Auth | Email/password with bcryptjs (cost 10), 30-day JWT, Google ID-token login. No refresh tokens, sessions, resets or email verification. |
| Messaging | 1:1 conversations only. Send via REST or WebSocket, list history, no edit/delete/reply/react/attachments. |
| Presence | In-memory `Map<userId, ws>`. Online = has an open socket. Bots are always "online". |
| Emotion engine | Keyword classifier (12 moods) with recency decay, optional Gemini call. Works as written; English only. |
| Scheduled messages / calls | `setInterval` every 10 s polling Postgres. Works on one instance. |
| AI bots | `jarvis`, `copilot`, `echo_bot` seeded users that reply via Gemini or canned rules. |
| Greeting cards | Static template list; "AI generation" is string lookup tables, no AI. |
| Calls | **Not implemented.** UI only. See C-09. |
| Friends | **Not implemented.** See H-08. |
| Typing, read receipts, unread counts | **Not implemented**, although README lists typing and receipts. `unread` is hard-coded to `0`. |
| Tests, CI, lint config for server, docs, migrations | None exist. |

## 2. Findings

Severity: Critical, High, Medium, Low.

### Critical

| ID | File | Problem | Why it matters | Fix | Status |
|---|---|---|---|---|---|
| C-01 | `server/socket/socketHandler.js` (`SEND_MESSAGE`) | No check that the sender belongs to `conversationId`. | Any authenticated user can post into any conversation and the server broadcasts it to its members. Message spoofing and harassment. | Verify `ConversationMember` before every socket event. | Fixed in code (Stage 2). Needs runtime verification against PostgreSQL. |
| C-02 | `server/controllers/chatController.js` `getMessages` | No membership check. | IDOR: any logged-in user reads any conversation by UUID. | Membership check, cursor pagination. | Fixed in code (Stage 2). Needs runtime verification. |
| C-03 | `chatController.js` `getConversationEmotion`, `getScheduledMessages`, `getScheduledCalls` | No membership check. | Reads private message content (emotion runs on last 15 messages) and schedules of other users. | Membership check. | Fixed in code (Stage 2). Needs runtime verification. |
| C-04 | `chatController.js` `deleteScheduledMessage`, `deleteScheduledCall` | Deletes by `id` only, no owner check. | Any user can cancel anyone's scheduled message or call. | Scope delete to `senderId`/`hostId`. | Fixed in code (Stage 2). Needs runtime verification. |
| C-05 | `chatController.js` `scheduleMessage`, `scheduleCall` | No membership check on `conversationId`. | A user can schedule messages into other people's conversations. | Membership check. | Fixed in code (Stage 2). Needs runtime verification. |
| C-06 | `server/seed.js` | Bot accounts `jarvis@blink.ai`, `copilot@blink.ai`, `echo@blink.ai` are created with password `password123`. | Anyone who reads the repo can log in as those accounts, which are members of conversations with real users. | Give bots unusable password hashes and a `isBot` flag that blocks login. Rotate in any seeded database. | Fixed in code: bots cannot log in; `seed.js` rotates passwords on re-run. Owner must re-run the seed on any deployed DB. |
| C-07 | `authController.js` `googleAuthUser` | Audience check runs only `if (GOOGLE_CLIENT_ID)`. `email_verified` is never checked. `idToken` is placed in the URL unencoded. | With the env var unset, a Google token minted for any other app is accepted. Without `email_verified`, an unverified address can claim an existing account. Account takeover. | Require `GOOGLE_CLIENT_ID` (fail closed), verify with `google-auth-library` or JWKS, require `email_verified`. | Fixed in code: fails closed without `GOOGLE_CLIENT_ID`, checks aud, iss, exp, `email_verified`. Needs a real Google token to verify. |
| C-08 | `authController.js` / `authMiddleware.js` | `JWT_SECRET` is never validated. If unset, `jwt.sign` throws on every login; if set to the `.env.example` placeholder, tokens are forgeable. | Weak-secret deployment gives full account takeover. | Validate env at boot (min length, reject placeholder). | Fixed: server exits at boot on missing, short or placeholder `JWT_SECRET`. |
| C-09 | `client/.../chat/page.jsx` `handleStartInstantCall` | Sets `status: "CONNECTED"` and shows a call timer without any media or signalling. | Presents a fake successful call. Violates the "never display a fake call" rule. | Replace with WebRTC (see roadmap Stage 7) or disable until built. | Partly fixed: fake call removed, UI states honestly that live calls are unavailable. WebRTC is Stage 7. |

### High

| ID | File | Problem | Why it matters | Fix | Status |
|---|---|---|---|---|---|
| H-01 | `server/server.js` | `app.use(cors())` allows every origin. No Helmet, no rate limiting, 10 MB JSON limit on every route. | CSRF-style abuse from any site if cookies are adopted, brute force, memory pressure. | Explicit origin allow-list, Helmet, per-route limits and body limits. | Partly fixed: CORS allow-list, interim security headers, 100 KB body limit, rate limits on auth and chat. Helmet and Redis limiter pending. |
| H-02 | `authController.js` | JWT lives 30 days, no refresh, no revocation, no logout effect (`logoutUser` returns 200 and does nothing). | A stolen token works for a month and cannot be revoked. | Short access token + rotating refresh token in an httpOnly cookie, `Session` table. | Fixed in code (sessions branch): 15 min access tokens, rotating refresh tokens, revocation. Runtime check pending. |
| H-03 | `client/src/utils/api.js`, `context/AuthContext.jsx` | Token stored in `localStorage`. | Any XSS reads it. | Move refresh token to httpOnly cookie, keep access token in memory. | Fixed in code (sessions branch): access token in memory, refresh token in httpOnly cookie. |
| H-04 | `socketHandler.js` | Token passed as `?token=` in the WebSocket URL. | URLs end up in proxy and server logs. | Short-lived one-time socket ticket or first-message auth. | Open. Mitigated: origin check on upgrade. Token is still in the URL until socket tickets ship. |
| H-05 | `socketHandler.js` | `clients` is `Map<userId, ws>` (one socket per user). | A second tab replaces the first; closing either deletes the entry, so the other stops receiving. Multi-device and multi-instance do not work. | Map of sets, Redis adapter for multiple instances. | Fixed in code: a user may hold up to 5 sockets. Cross-instance presence pending (Stage 8). |
| H-06 | `socketHandler.js` | No heartbeat, no payload validation, no rate limit, no max payload size, no connection cap. Handler errors are swallowed. | Dead connections linger; a client can flood the server. | `ping`/`pong`, `maxPayload`, per-connection rate limit, schema validation. | Partly fixed: 16 KB max payload, heartbeat, per-socket rate limit, connection caps, payload validation. Schema library pending. |
| H-07 | `emotionClassifier.js`, `socketHandler.js` | When `GEMINI_API_KEY` is set, the last 15 messages of every conversation are sent to Gemini on every message with no user consent, no rate limit and no cost cap. The key is sent as a URL query parameter. | Private conversations leave the system without consent. Cost and key-in-logs risk. | Opt-in per user, local classifier by default, key in `x-goog-api-key` header, quotas. | Partly fixed: cloud classification is off unless the operator sets `ALLOW_CLOUD_AI_CLASSIFICATION=true`; key in header; new assistant requires per-user opt-in (all members for conversation features). Per-user consent for mood detection pending. |
| H-08 | `client/.../friends/page.jsx`, `userController.js` `searchUsers` | "Friends" is every user in the database (`/users/search` with empty `q`), with `Math.random()` mutual counts. "Add friend" just opens a chat. No friend model exists. | Fake data presented as real; every user can DM every user; full user enumeration. | `FriendRequest`/`Friendship`/`UserBlock` models and endpoints; minimum query length. | Fixed in code (friends and blocks branch). Reports and suggestions pending. |
| H-09 | `chatController.js` `sendMessage` | `recipientId` is not validated to exist or be allowed. The "existing conversation" lookup matches any conversation containing both users, including future groups. Two concurrent requests can create two conversations. | Duplicate conversations, wrong-conversation delivery. | Direct conversations keyed by sorted user pair with a unique constraint; transaction. | Partly fixed: recipient validated, only two-person conversations reused, send in a transaction. Unique direct key pending migration. |
| H-10 | `userController.js` `updateUserProfile`; `client/.../profile/page.jsx` | `profileImage` accepts any string. The client sends a base64 data URL read by `FileReader` and it is stored in the `User` row. No size, type or length validation on `name`, `bio`, `username`. | Database bloat (up to the 10 MB body), unvalidated URLs rendered in `<img>`, arbitrary username characters. | Upload endpoint with type and size checks, object storage, Zod schemas. | Partly fixed: strict validation of name, bio, username, image (https or raster data URL). Object storage pending. |
| H-11 | `authController.js` `registerUser`/`loginUser` | No input validation, no email normalization, no password policy, no rate limiting. `findFirst` + `create` race on duplicate users returns 500. | Brute force, duplicate-case emails, weak passwords. | Zod, lower-cased email, attempt limiter, catch `P2002`. | Fixed in code: validation, password policy, case-insensitive uniqueness, P2002 handling, login limiter. Zod pending. |
| H-12 | `utils/scheduler.js` | Reads due rows, creates a message, then deletes the row, with no transaction or lock. | Two instances, or a crash between create and delete, produce duplicate or repeated delivery. The delivered message's `createdAt` is set to `scheduledAt`, which can place it before already-delivered messages. | Atomic claim (`UPDATE ... WHERE status='PENDING' RETURNING`) or BullMQ job with idempotency key; use delivery time. | Fixed in code: atomic claim inside a transaction, no overlapping ticks. BullMQ pending (Stage 7b). |
| H-13 | `socketHandler.js` `triggerAIReplyIfNeeded` + `AI_BOTS` | User text is concatenated into the Gemini prompt (`User message: "${userMsg}"`). No limits per user. | Prompt injection and unbounded cost. | Separate system and user parts, length cap, per-user quota. | Partly fixed: untrusted text sent as user content, system instruction separate, output cap, per-user quota. |

### Medium

| ID | File | Problem | Fix | Status |
|---|---|---|---|---|
| M-01 | `server/prisma/` | No `migrations/` directory. The schema has only ever been applied with `db push` (inferred; README to be checked). | Baseline migration from the live schema, then `prisma migrate deploy`. | Open |
| M-02 | `schema.prisma` | No indexes beyond unique keys. `Message` lacks an index on `(conversationId, createdAt)`. `ScheduledMessage` lacks `(isSent, scheduledAt)`. `ScheduledCall` lacks `(status, scheduledAt)`. | Add composite indexes. | Open |
| M-03 | `schema.prisma` | `ConversationParticipant` has no role, no `lastReadAt`, so groups, unread counts and receipts cannot be modelled. `Message` has no edit/delete/reply fields. `callType` and `status` are free strings, not enums. | Extend schema through migrations (see ARCHITECTURE). | Open |
| M-04 | `chatController.js` `getMessages` | Returns the entire history with no limit. | Cursor pagination. | Open |
| M-05 | `chatController.js` `getConversations` | One query per conversation for the last message (included relation), `unread: 0`. | Last-message pointer on `Conversation`, unread via `lastReadAt`. | Open |
| M-06 | `chatController.js` `scheduleCall` | The system message is saved without `include`, broadcast without an `id`, so clients cannot deduplicate it. | Reuse a shared `createMessage` service. | Fixed in code. |
| M-07 | `server.js` | `connectDB()` is not awaited, no graceful shutdown, no health endpoint, `console.log` for every request (includes tokens, see M-08). | Health route, `SIGTERM` handler, structured logger. | Partly fixed: `/healthz`, `/readyz`, graceful shutdown, awaited DB connect. Structured logger pending. |
| M-08 | `authMiddleware.js`, `authController.js`, `chatController.js` | Logs the first 10 characters of bearer tokens, login emails and full message text. | Remove; use a logger with redaction. | Fixed: token, email and message-text logging removed from handlers I rewrote. |
| M-09 | `server/package.json`, root `package.json` | Root declares Prisma `^7.9.1`, server `^6.19.3`. Root `package.json` has no scripts and is unused. | Remove root manifest or make it a workspace. | Fixed: root manifest removed. |
| M-10 | `server/.env.example` | Lists `DB_URI=mongodb://...`, but the app uses `DATABASE_URL`. Omits `GEMINI_API_KEY`, `GOOGLE_CLIENT_ID`. | Rewrite, see `docs/ENVIRONMENT_VARIABLES.md` (to be written). | Fixed: server `.env.example` rewritten; client `.env.example` added. |
| M-11 | `client/.next/` | 39 build files are tracked by git (`git ls-files client/.next`). `client/.gitignore` does not exclude `.next`. | `git rm -r --cached client/.next`, add to ignore. | Fixed: `client/.next` untracked. |
| M-12 | `client/.../chat/page.jsx` | WebSocket URL hard-coded to `localhost:5001`; `api.js` falls back to `localhost:5001/api`. Chat page is 1,303 lines in one component. | `NEXT_PUBLIC_WS_URL`, split into components. | Partly fixed: `NEXT_PUBLIC_WS_URL` added. Component split pending. |
| M-13 | `client/.../chat/page.jsx` | Optimistic message removal matches by text and sender, not by an idempotency key. Two identical messages sent quickly collapse into one. No failed state, no reconnect, no resync after a drop. | Client message ID + ack. | Open |
| M-14 | `client/src/components/GoogleAuthModal.jsx` | A hard-coded fallback Google client ID is used when the env var is missing. | Remove fallback; show an honest "not configured" state. | Fixed: fallback removed, modal shows not-configured state. |
| M-15 | `client/.../profile/page.jsx` | `await new Promise(r => setTimeout(r, 800)) // Simulate api call`, "Social details mockup" section, `stats.friends` is the number of conversations, `cardsCreated: 0` is hard-coded in `getUserProfile`. | Remove fake delay; real counts. | Fixed in code (privacy-settings branch): fake delay, hard-coded profile details, and fake counts removed. |
| M-16 | `client/src/App.jsx`, `main.jsx`, `index.html`, `assets/react.svg` | Leftover Vite files unused by the Next app. | Delete after confirming no imports. | Fixed: Vite leftovers removed. `src/index.css` is also unreferenced and can go. |
| M-17 | `cardController.js` | `generateCard` is described as AI generation but only maps strings. Templates are hard-coded mock data. | Rename to what it is, or wire to Gemini behind the AI settings. | Open |

### Low

| ID | File | Problem | Status |
|---|---|---|---|
| L-01 | `server/test_all_emotions.js`, `test_scores.js` | Ad-hoc scripts; `test_scores.js` copies the keyword table and instantiates its own `PrismaClient`. Not a test suite. | Open |
| L-02 | `client/package.json` | `lint` script is `next lint`, which was removed in Next 16. `@tailwindcss/vite` is unused in a Next app. | Partly fixed: `lint` script now `eslint src`. Unused `@tailwindcss/vite` remains. |
| L-03 | `README.md` | Links to a local file path on the author's machine. Claims typing indicators and receipts that do not exist. | Open |
| L-04 | `server/utils/emotionClassifier.js` | Keyword lists are English only. Words such as `work`, `hi`, `dream` appear in two moods. `classifyLocally` compiles a regex per keyword per message per call. | Open |
| L-05 | `server/package.json` | No `dev`, `lint`, `test` or `migrate` scripts. `engines` field missing. | Fixed: `dev`, `test`, `seed` scripts and `engines` added. |

## 3. Not verified

- Whether the deployed database was created with `db push` or migrations. No migration files exist; confirm with the repository owner before the baseline migration.
- Runtime behaviour. The sandbox cannot install packages (see Blockers), so no build, lint or test result exists for the current code. Findings are from reading code.

## 4. Environment blockers found during the audit

1. `npm ci` and `npm view` return `403 Forbidden` from `registry.npmjs.org` for every package. New dependencies (Zod, Helmet, rate limiter, BullMQ, Vitest, Playwright, TanStack Query) cannot be installed here, and the client cannot be built or linted. `server/node_modules` contains only the 69 packages that were already there.
2. No PostgreSQL or Redis binary exists in the sandbox, so migrations, integration tests and BullMQ cannot run here.

Consequence: code written in this sandbox can be syntax-checked with `node --check` but not executed end to end. Test results will not be claimed unless they were run.
