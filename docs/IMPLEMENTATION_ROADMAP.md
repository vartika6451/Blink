# Blink 2.0 Implementation Roadmap

Status key: Done, In progress, Planned, Blocked. As of 2026-11-29 Stage 1 is done and Stages 2a, 2b and 2c are implemented in code (branch `fix/stage-2-security`) but not yet run against PostgreSQL.

## Constraints

| ID | Constraint | Effect |
|---|---|---|
| B-1 | npm registry returns 403 in the sandbox | No new dependencies, no client build, no lint, no Vitest/Playwright runs here. |
| B-2 | No PostgreSQL, no Redis in the sandbox | No migration run, no DB integration tests, no BullMQ here. |
| B-3 | Scope of the brief is several person-months | Delivered in separate, reviewable pull requests per stage. |

Work that does not hit B-1 or B-2 (pure code changes with built-in Node modules and already-installed packages) can be written and checked with `node --check` and small Node scripts. Everything else needs a working environment: either a sandbox with registry access or the owner's machine and CI.

## Stages

| Stage | Scope | Needs new packages | Needs DB/Redis to verify | Status |
|---|---|---|---|---|
| 1 Audit | Four audit docs | No | No | Done |
| 2a Authorization | `requireMembership` on every REST handler and socket event (C-01 to C-05, C-10); scheduled item ownership | No | Yes, for runtime check | Implemented, unverified at runtime |
| 2b Auth hardening | Block bot logins (C-06), Google verification (C-07), env validation (C-08), JWT lifetime, remove token logging (M-08), explicit CORS, body limits, WS origin check and heartbeat (H-01, H-04, H-06) | No (Helmet and rate limits later) | Yes | Implemented, unverified at runtime |
| 2c Repo hygiene | Untrack `client/.next`, fix `.env.example`, remove root manifest and Vite leftovers, fix `lint` script (M-09 to M-11, M-16, L-02) | No | No | Done |
| 2d Migrations | Baseline migration, indexes (M-01, M-02, part of M-03). Enums still pending | No | Yes | Written, not executed. Instructions in `docs/DATABASE_SCHEMA.md` |
| 3 Messaging core | `createMessage` service, idempotency keys, ack, pagination, edit/delete/reply/react, unread and read receipts, typing, reconnect sync | Zod | Yes | Backend and chat page implemented, not run end to end. Pending: attachments, forward, pin, star, search, drafts, voice, link previews, delivery receipts, virtualized list, group chats |
| 3b Media | Upload endpoint, validation, private storage, signed URLs | multer or similar, S3 SDK | Yes, plus storage account | Planned |
| 4 UI/UX | TypeScript migration, split `chat/page.jsx`, Retro/Modern modes, accessibility, command palette, skeletons | TypeScript, shadcn/ui, TanStack Query | Client build | Planned |
| 5 Social | Friend requests and blocks (H-08), profiles, groups, stories, polls | Zod | Yes | Planned |
| 6 AI | Opt-in consent, per-conversation theme preferences, assistant, smart search, quotas | None beyond Zod | Yes, plus Gemini key | Planned |
| 7 Calls and notifications | WebRTC with WebSocket signalling, TURN credentials, call history; notification model and Web Push | web-push | Yes, plus TURN service | Planned; replaces C-09 fake call |
| 7b Scheduling | BullMQ, atomic delivery, retries, calendar events (H-12) | bullmq, ioredis | Yes, plus Redis | Planned |
| 8 Scale | Redis adapter and presence, caching, query review | ioredis | Yes | Planned |
| 9 Tests | Vitest unit and integration tests, Playwright for the 18 listed flows | vitest, playwright | Yes | Planned |
| 10 Production | GitHub Actions, health checks, graceful shutdown, structured logging, deployment docs, remaining docs from Phase 13 | pino, others | Yes | Planned |

## Interim safety recommendation

Until Stage 2a and 2b ship, do not expose the current server to the internet with real users. Findings C-01 to C-07 allow reading and writing other users' conversations and logging in as the seeded bot accounts. If a database seeded with `seed.js` is already deployed, change the passwords of the three bot accounts now.

## Decisions needed from the repository owner

1. Is there a live database, and was it created with `prisma db push`? This decides how the baseline migration is written.
2. TypeScript migration (Phase 10) touches every client file. Do it before or after the feature stages? Recommendation: after Stage 3, so the messaging changes are not rewritten twice.
3. Hosting targets for the long-running backend (Render, Railway, Fly.io, other), Redis provider and object storage provider.
4. Whether the greeting-card studio stays. It is outside the brief and currently uses static data.
5. Environment: either a sandbox with npm registry access, or run builds and tests on your side and share the output.

## Progress update
Done in code (see the pull request list and `CHANGELOG.md`): security hardening, messaging core, friends and blocks, notifications, AI assistant, groups, calls, search, sessions, uploads, privacy settings, message actions, disappearing messages, drafts, polls, stories, CI and documentation.

Remaining: group invite links, link previews, email-based account flows and account deletion, browser push, Redis and BullMQ, TypeScript migration, UI redesign and accessibility pass, Playwright end-to-end tests, structured logging and error monitoring, and the Helmet/Zod/Vitest tooling swap (needs registry access).
