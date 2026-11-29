# Blink Security Audit

Audit date: 2026-11-29. Method: manual source review of `server/` and the client auth, API and chat code. No dynamic testing was possible (see `CODEBASE_AUDIT.md`, section 4). Finding IDs refer to `CODEBASE_AUDIT.md`.

## Summary

| Severity | Count | IDs |
|---|---|---|
| Critical | 9 | C-01 to C-08 and C-10 (C-09 is a fake-feature issue, listed in the codebase audit) |
| High | 10 | H-01 to H-07, H-10, H-11, H-13 (H-09 is a data-integrity issue) |
| Medium | 3 | M-08, M-10, M-14 |

## Checklist from the brief, checked against code

### Authentication

| Requirement | Present? | Evidence |
|---|---|---|
| Strong hashing | Partial | bcryptjs cost 10 (`authController.js`). Acceptable; raise to 12 or use Argon2id. |
| Short access token | No | `expiresIn: "30d"` (H-02). |
| Refresh rotation / revocation | No | No refresh token, no session table. |
| Secure cookies | No | Token in `localStorage` (H-03). |
| Per-device logout, logout-all | No | `logoutUser` is a no-op. |
| Login rate limit | No | No limiter dependency installed (H-11). |
| Password reset, email verification | No | No routes, no mail provider, no token model. |
| Account deletion | No | No route. Cascading FKs exist in schema. |
| Google login safe | No | C-07. |

### Authorization

| Requirement | Present? | Evidence |
|---|---|---|
| Membership check before message read | No | C-02 |
| Membership check before message write (REST) | Partly | `sendMessage` by `recipientId` creates a conversation with anyone; with `conversationId` it does not check membership (new finding **C-10**, same cause as C-01). |
| Membership check before message write (WebSocket) | No | C-01 |
| Ownership on scheduled item mutation | No | C-04 |
| Group admin rules | N/A | No groups exist yet. |

**C-10** `server/controllers/chatController.js` `sendMessage`: when `conversationId` is supplied, the code writes the message and broadcasts to that conversation without checking the caller is a participant. Same fix as C-01. Status: Fixed in code (Stage 2), needs runtime verification.

### API hardening

| Item | Present? |
|---|---|
| Input validation (Zod) | No, handlers only check truthiness |
| CORS allow-list | No, `cors()` default allows all |
| Helmet | No |
| Rate limiting | No |
| Body limits | 10 MB globally |
| Safe errors | Mostly: global handler returns a generic message. `err.stack` is logged, not returned. Good. |
| SQL injection | Low risk. All queries use Prisma's query builder; no `$queryRaw` found. |
| XSS | React escapes output. No `dangerouslySetInnerHTML` found in `client/src`. User-supplied `profileImage` is rendered as image `src` without validation (H-10). |
| CSRF | Not applicable today (bearer header). Becomes relevant when cookies are introduced; plan uses `SameSite` + origin check. |

### WebSocket

| Item | Present? |
|---|---|
| Authentication on connect | Yes, JWT verified (but passed in URL, H-04) |
| Revalidation of user existence | No. A deleted user's token still connects. |
| Per-event authorization | No (C-01) |
| Payload validation | Minimal (`conversationId`, `text` truthy; no length cap) |
| Heartbeat / timeouts | No |
| Connection limits, rate limits | No |
| `maxPayload` | Library default (100 MiB) |
| Origin check on upgrade | No. `server.on("upgrade")` accepts any origin. |
| Reconnect and resync | No |

### Files

No upload endpoint exists. Profile images are base64 strings in the database (H-10). Message `fileUrl` exists in the schema but is never written. Nothing to scan or sign yet.

### AI

| Item | Status |
|---|---|
| Key kept server-side | Yes. `GEMINI_API_KEY` is read only in `server/`. Not exposed through `NEXT_PUBLIC_`. |
| Key in header rather than URL | No (H-07). |
| Consent for sending chats to a third party | No (H-07). |
| Prompt-injection separation | No (H-13). |
| Rate limits and cost caps | No. |
| AI replies marked as AI | Bots are ordinary users; the UI does not label them. |

### Secrets

- `server/.env.example` contains only placeholders. No real secrets were found in the tracked files I inspected (`git ls-files | grep env` lists only `.env.example`). I did not scan git history; run `gitleaks` against it before publishing.
- `GoogleAuthModal.jsx` contains a hard-coded Google OAuth client ID. Client IDs are public by design, but the fallback hides misconfiguration (M-14).
- `server/seed.js` contains the bot password (C-06).

## Fix order

1. C-01, C-02, C-03, C-04, C-05, C-10: one `requireMembership` helper used by every REST handler and socket event.
2. C-06, C-07, C-08: bot login block, Google verification, boot-time env validation.
3. H-01, H-02, H-03, H-04, H-11: Helmet, CORS allow-list, rate limits, Zod, session model with refresh rotation.
4. H-05, H-06, H-12: socket registry, heartbeat, atomic scheduler claim.
5. H-07, H-13: AI consent flag and quotas.

Items 1 and 2 need no new packages and can be implemented and syntax-checked in this sandbox. Items 3 to 5 need Zod, Helmet, a rate limiter and Redis.
