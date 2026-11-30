# Blink

A retro-styled, real-time messaging app with an AI mood-theme engine. Next.js client, Node/Express API with WebSockets, PostgreSQL.

> **Status.** Features are implemented and covered by unit tests, and CI applies every migration to a real PostgreSQL and runs an API integration suite. Several features still need a manual check in real browsers (calls, uploads, voice recording). See [What is verified](#what-is-verified).

## Features
- **Messaging:** one-to-one and group chats, instant delivery, edit, delete, reply, emoji reactions, read receipts, typing, unread counts, drafts, search with natural-language filters, pin, star, forward, copy, polls, voice messages, image/video/audio/PDF attachments, shared media gallery, disappearing messages, scheduled messages.
- **Reliable delivery:** idempotent sends, server acknowledgements, retry for failed messages, automatic reconnect with recovery of missed messages.
- **Social:** friend requests, blocking, groups with owner/admin/member roles, 24-hour stories, privacy settings (read receipts, online status, searchability).
- **Calls:** one-to-one audio and video over WebRTC with screen sharing and device selection. Needs a TURN server for restrictive networks ([docs/CALLING.md](docs/CALLING.md)).
- **AI:** 12 conversation moods that restyle the UI (local classifier, optional Gemini), and an opt-in assistant (summaries, replies, rewrite, translate). Nothing is sent to an AI provider without explicit consent.
- **Security:** rotating refresh tokens in httpOnly cookies, revocable sessions, per-request authorization on every conversation, rate limits, validated input, private file storage with short-lived signed links.
- **Notifications:** in-app notifications with per-type preferences. Browser push is not implemented.

Not built yet: group invite links, link previews, email-based flows (password reset, verification), account deletion, browser push, TypeScript migration, Redis-based multi-instance scaling. See [docs/IMPLEMENTATION_ROADMAP.md](docs/IMPLEMENTATION_ROADMAP.md).

## Quick start (local)
Requires Node 20+ and PostgreSQL 14+.

```bash
git clone https://github.com/vartika6451/Blink.git && cd Blink

# API
cd server
npm ci
cp .env.example .env          # set DATABASE_URL and JWT_SECRET (openssl rand -hex 32)
npx prisma generate
npx prisma migrate deploy     # fresh database. Existing database: see docs/DEPLOYMENT.md
npm run seed                  # optional: creates the Jarvis / Copilot / Echo assistant accounts
npm run dev                   # http://localhost:5001

# Client (second terminal)
cd client
npm ci
cp .env.example .env.local
npm run dev                   # http://localhost:3000
```

A throwaway database with Docker: `docker run -d -e POSTGRES_PASSWORD=blink -e POSTGRES_DB=blink -p 5432:5432 postgres:16`.

## Scripts (server)
| Command | Purpose |
|---|---|
| `npm test` | Unit tests (no database needed) |
| `npm run test:integration` | API tests against a real, migrated PostgreSQL (`DATABASE_URL`, `JWT_SECRET` set) |
| `npm run check` | Syntax check of every server file |
| `npm run migrate:deploy` / `migrate:status` | Apply / inspect migrations |

## Documentation
[Architecture](docs/ARCHITECTURE.md) · [API](docs/API_DOCUMENTATION.md) · [Database](docs/DATABASE_SCHEMA.md) · [Environment variables](docs/ENVIRONMENT_VARIABLES.md) · [Deployment](docs/DEPLOYMENT.md) · [Testing](docs/TESTING.md) · [Uploads](docs/UPLOADS.md) · [Calling](docs/CALLING.md) · [Security policy](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Audit](docs/CODEBASE_AUDIT.md)

## What is verified
- **Unit tests** (about 190) cover validation, authorization rules, state machines, signing (including the AWS SigV4 worked example), and services against in-memory stand-ins for the database.
- **CI** (`.github/workflows/ci.yml`) applies the migrations to PostgreSQL, checks they match `schema.prisma`, runs the API integration suite (auth, sessions, IDOR checks, WebSocket delivery, uploads, groups, rate limits), builds the client, and scans dependencies and secrets.
- **Needs manual verification:** real audio/video calls between two browsers, file upload and voice recording in a browser, an S3/R2 bucket, ClamAV, the Gemini integration. Checklists are in `docs/CALLING.md` and `docs/UPLOADS.md`.

## Tech stack
Next.js (App Router), React, Tailwind CSS v4, Framer Motion, Lucide · Node.js, Express 5, `ws`, Prisma, PostgreSQL · WebRTC · optional Google Gemini.

## License
No license has been chosen yet. Until one is added, all rights are reserved by the author.
