# Security policy

## Reporting a vulnerability
Please report security problems privately through GitHub: **Security tab, "Report a vulnerability"** on this repository. Include steps to reproduce and the affected version or commit. Do not open a public issue or pull request for an unpatched vulnerability.

You can expect an acknowledgement within a few days. Please give us reasonable time to fix the issue before disclosing it.

## Scope
The API (`server/`), the web client (`client/`), and the deployment configuration documented here.

## Security model in brief
- **Authentication:** bcrypt password hashes, 15-minute access tokens (kept in memory), single-use rotating refresh tokens in an `HttpOnly` cookie stored only as hashes, replay detection that revokes the session, per-device revocation and "log out everywhere". Google sign-in verifies audience, issuer, expiry and `email_verified`.
- **Authorization:** every conversation read or write checks membership on the server (REST and WebSocket). Non-members get 404. Group actions are role-checked. Stories are friends-only (or selected friends), and blocks close direct chats.
- **Input and transport:** validation on every route, rate limits on authentication, messaging, uploads, AI and search, explicit CORS origins, security headers, small body limits, safe error responses (no stack traces in production).
- **WebSockets:** authenticated at upgrade against a live session, origin-checked, size- and rate-limited, heartbeat, per-user connection cap, per-event authorization.
- **Files:** type decided from file contents against an allow-list, size limits, random storage names, private storage, 5-minute signed links, optional ClamAV scanning, orphan cleanup.
- **AI:** keys stay on the server. Conversation text is sent to a provider only after opt-in by everyone in the conversation, with rate limits and output caps.
- **Calls:** TURN credentials are generated per user and expire after an hour. The TURN secret never reaches the browser.

## Known limitations
- Live state (presence, calls, rate-limit counters) is in memory, so run **one API instance** until the Redis adapter exists.
- Prompt injection into the AI assistant is mitigated, not eliminated. AI output is shown as plain text and labelled.
- Disappearing messages and deletion cannot stop screenshots or copies.
- Passwords cannot yet be reset by email, and email addresses are not verified.
- The WebSocket token is sent in the connection URL (short-lived). Proxies should not log query strings.

## Operating safely
Use a strong `JWT_SECRET`, set `CORS_ORIGINS` to your exact frontend origins, serve everything over HTTPS, keep the storage bucket private, rotate the seeded assistant accounts by re-running the seed, and keep dependencies updated (Dependabot and `npm audit` run in CI).
