# Deployment

## Topology
```
Browser ──► Vercel (Next.js client)
   │
   └─► API host (Node, long-running)  ──► PostgreSQL (managed)
         HTTPS + WebSocket (wss)     ──► private S3-compatible bucket (uploads)
                                     ──► Gemini (optional)
   WebRTC media ──► peers, via your TURN server when needed
```
The API holds WebSocket connections and a background scheduler, so it needs a **long-running Node process** (Render, Railway, Fly.io, a VM or container). Serverless platforms such as Vercel functions cannot host it. Vercel is suitable for the Next.js client only.

## 1. Database
Create a managed PostgreSQL 14+ database and note its connection string.
- **New database:** `cd server && npm ci && npx prisma generate && npx prisma migrate deploy`
- **Database created earlier with `prisma db push`:** back it up first (`pg_dump`), then mark the baseline as already applied and apply the rest:
  ```bash
  npx prisma migrate resolve --applied 20260101000000_baseline
  npx prisma migrate deploy
  ```
  First run `npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script` against a copy to see exactly what differs.
- Run `npx prisma migrate deploy` with every release, before starting the new version. Migrations are additive and the rollback SQL is in each file header.
- After migrating a database seeded with the old `seed.js`, run `npm run seed` once to replace the assistant accounts' known password.

## 2. API
Build: `npm ci && npx prisma generate`. Start: `npm start`. Health checks: `GET /healthz` (process) and `GET /readyz` (database). The process shuts down gracefully on SIGTERM.

Required environment: `DATABASE_URL`, `JWT_SECRET` (32+ random characters), `CORS_ORIGINS` (your exact client origin, for example `https://app.example.com`), `NODE_ENV=production`. Full list: [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md).

Behind a reverse proxy or platform router:
- Set `TRUST_PROXY=1` so rate limits use real client IPs.
- Allow WebSocket upgrades, and raise the request body limit to at least 51 MB for `/api/attachments` (proxy defaults are often 1 MB).
- Do not log URL query strings (the WebSocket token is in the URL).

### Frontend and API on different domains
Set `COOKIE_SAMESITE=none` (the default in production) and serve both over HTTPS. The refresh cookie is then `Secure; SameSite=None`. If both sit under one parent domain (`app.example.com` and `api.example.com`) you may instead use `COOKIE_SAMESITE=lax` with `COOKIE_DOMAIN=.example.com`. Set `CORS_ORIGINS` to the exact client origin; credentials are only allowed for listed origins.

## 3. Client (Vercel)
Root directory `client`, framework Next.js. Environment: `NEXT_PUBLIC_API_URL=https://api.example.com/api`, `NEXT_PUBLIC_WS_URL=wss://api.example.com`, optional `NEXT_PUBLIC_GOOGLE_CLIENT_ID`. Only public values belong in `NEXT_PUBLIC_*` variables.

## 4. Uploads
Local disk storage works only with a persistent volume on a single instance. For production use a private S3-compatible bucket (`STORAGE_DRIVER=s3`, see [UPLOADS.md](UPLOADS.md)). Do not make the bucket public. Optionally run ClamAV and set `CLAMAV_HOST`.

## 5. Calls
Provide a TURN server (coturn) and set `TURN_URLS` and `TURN_SECRET` on the API ([CALLING.md](CALLING.md)). Without it calls fail on many mobile and corporate networks.

## 6. Optional services
`GEMINI_API_KEY` enables the AI assistant and the assistant bots' model replies. `GOOGLE_CLIENT_ID` (server and client) enables Google sign-in.

## Scaling and limits
- Run **one** API instance. Presence, call state, rate-limit counters and WebSocket fan-out live in process memory. The scheduler's claims are atomic in the database, so a second instance would not duplicate scheduled sends, but users on different instances would not receive each other's real-time events. Redis (pub/sub, shared counters) is the next step before scaling out.
- Set `?connection_limit=` in `DATABASE_URL` to stay under your database plan's connection limit.
- Message search uses `ILIKE`. Add a `pg_trgm` index if conversations grow very large.

## Release checklist
1. CI is green on the commit (migrations apply cleanly, no schema drift, integration tests pass).
2. Back up the database.
3. `npx prisma migrate deploy`.
4. Deploy the API, then the client.
5. Check `/readyz`, log in, send a message in two browsers, open an attachment.

## Monitoring
Logs go to stdout. Point your platform's log drain or an error tracker (for example Sentry) at the API process. Structured JSON logging is not implemented yet.
