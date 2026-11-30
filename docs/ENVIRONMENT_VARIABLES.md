# Environment variables

## Server (`server/.env`)
| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `JWT_SECRET` | yes | 32+ random characters; the server exits if missing, short or a placeholder |
| `CORS_ORIGINS` | production | Comma-separated exact frontend origins (also used for WebSocket origin checks). Never `*` |
| `PORT` | no | Default 5001 |
| `NODE_ENV` | no | `production` hides stack traces and requires `CORS_ORIGINS` |
| `JWT_EXPIRES_IN` | no | Access token lifetime, default `15m` |
| `REFRESH_TOKEN_DAYS` | no | Refresh session lifetime, sliding, default 30 |
| `COOKIE_SAMESITE` | no | `lax` (default in development) or `none` (default in production, needed when the frontend and API are on different sites; cookie is then always `Secure`) or `strict` |
| `COOKIE_DOMAIN` | no | Only if the cookie must be shared across subdomains |
| `TRUST_PROXY` | no | Set to `1` behind one reverse proxy so rate limits see real client IPs |
| `GOOGLE_CLIENT_ID` | no | Enables Google sign-in. Must equal the client value |
| `GEMINI_API_KEY` | no | Enables the AI assistant and the Jarvis/Copilot bots' model replies. Server-side only |
| `GEMINI_MODEL` | no | Default `gemini-2.5-flash` |
| `ALLOW_CLOUD_AI_CLASSIFICATION` | no | `true` sends recent chat text to Gemini for mood detection. Default off. Do not enable without telling users |
| `STUN_URLS` / `TURN_URLS` / `TURN_SECRET` | Calling. See `docs/CALLING.md`. `TURN_SECRET` is server-only |
| `STORAGE_DRIVER` | no | `local` (default) or `s3`. See `docs/UPLOADS.md` |
| `UPLOAD_DIR` / `API_PUBLIC_URL` | no | Local driver: folder and public API URL used in signed links |
| `S3_ENDPOINT` `S3_BUCKET` `S3_ACCESS_KEY_ID` `S3_SECRET_ACCESS_KEY` `S3_REGION` `S3_FORCE_PATH_STYLE` | s3 only | S3-compatible private bucket. Server-only secrets |
| `CLAMAV_HOST` / `CLAMAV_PORT` | no | Enables virus scanning of uploads (fail closed) |
| `WS_MAX_CONNECTIONS` | no | WebSocket cap per process, default 5000 |

## Client (`client/.env.local`)
Everything prefixed `NEXT_PUBLIC_` is visible in the browser. Never put secrets here.
| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_API_URL` | API base, e.g. `http://localhost:5001/api` |
| `NEXT_PUBLIC_WS_URL` | WebSocket base, e.g. `ws://localhost:5001` (use `wss://` in production) |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Optional; empty hides Google sign-in |
