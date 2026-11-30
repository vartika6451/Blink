# File attachments and voice messages

Images (PNG, JPEG, GIF, WebP), video (MP4, WebM), audio (MP3, OGG, WAV, M4A, WebM voice recordings) and PDF files, up to 5 per message. Voice messages are recorded in the browser and sent as audio attachments.

## How a file travels
1. The browser sends the raw bytes to `POST /api/attachments` (`Content-Type: application/octet-stream`, `X-File-Name`, optional `X-Upload-Kind: voice`).
2. The server decides the type **from the file's bytes**. The name and declared type are ignored. Anything not on the allow-list is rejected (executables, scripts, SVG, HTML, zip/Office files).
3. Size limits per kind: images 10 MB, audio 10 MB, documents 20 MB, video 50 MB. The declared length is checked before the body is read.
4. Optional virus scan (ClamAV). If `CLAMAV_HOST` is set, nothing is stored without a clean result; an unreachable scanner blocks uploads (fail closed).
5. The file is stored under a random key (`attachments/<uuid>.<ext>`). The client's file name is only kept as a display name, sanitised (no paths, control or bidi characters).
6. The upload is "pending" and visible only to its uploader until it is sent with a message (`attachmentIds`). Pending uploads older than 24 hours are deleted. At most 20 pending uploads per user, 60 uploads per hour.
7. To show a file, the client asks `GET /api/attachments/:id/url`. The server checks the caller is the uploader (pending) or a member of the message's conversation, then returns a link valid for 5 minutes. Files are never public.
8. Deleting a message deletes its files.

Served files carry `Content-Type` from the detected type, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`, and documents download as attachments.

## Storage drivers (`STORAGE_DRIVER`)
- `local` (default): files in `UPLOAD_DIR` (default `./uploads`), served by this API via HMAC-signed, expiring links (`/files/:id?exp=&sig=`, with Range support for video). Suitable for development and a single server with a persistent disk. Set `API_PUBLIC_URL` to your API's public URL behind a proxy.
- `s3`: any S3-compatible service (AWS S3, Cloudflare R2, MinIO). The bucket must be **private**. Required: `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`; optional `S3_REGION` (R2 uses `auto`), `S3_FORCE_PATH_STYLE=true` for MinIO. The server uploads with a presigned PUT and hands browsers a presigned GET that pins the content type and disposition. The signing code reproduces the worked example in the AWS documentation (see `tests/signing.test.js`), but it has not been run against a real bucket.

## Not included
- Image resizing or thumbnails (full images are loaded).
- Streaming uploads: the file is held in memory during upload (at most 50 MB per request). Behind a proxy raise its body-size limit to at least 51 MB for `/api/attachments`.
- Office documents and archives (their formats cannot be reliably checked).
- Link previews, GIF search, stickers.
- Per-user storage quotas.

## Manual checks
Upload each type; try renaming an `.exe` to `.png`; try a 60 MB file; open an attachment link in a private window after 6 minutes (it must fail); open a link for a conversation you are not in (404); delete a message and confirm the file disappears from `UPLOAD_DIR`; record a voice message.
