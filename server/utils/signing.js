// utils/signing.js
// Two signing helpers:
//  1. short-lived tokens for files served by this server (local storage driver)
//  2. AWS Signature V4 query-string presigning for S3-compatible object storage (S3, R2, MinIO)
// Both only use Node's crypto HMAC/SHA-256 primitives.
import crypto from "crypto";

const hmacHex = (key, data) => crypto.createHmac("sha256", key).update(data).digest("hex");

// ---------------------------------------------------------------- local file tokens

export const signFileToken = (secret, attachmentId, expiresAtMs) =>
  hmacHex(`${secret}:files`, `${attachmentId}.${expiresAtMs}`);

export const verifyFileToken = (secret, attachmentId, expiresAtMs, signature, now = Date.now()) => {
  const exp = Number(expiresAtMs);
  if (!Number.isFinite(exp) || exp < now || typeof signature !== "string") return false;
  const expected = Buffer.from(signFileToken(secret, attachmentId, exp), "hex");
  let given;
  try {
    given = Buffer.from(signature, "hex");
  } catch {
    return false;
  }
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
};

// ---------------------------------------------------------------- AWS SigV4 presign

const sha256Hex = (data) => crypto.createHash("sha256").update(data).digest("hex");
const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();

// RFC 3986 encoding as required by SigV4 ("/" is kept only in the path).
const encode = (value) => encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const encodePath = (path) => path.split("/").map(encode).join("/");

/**
 * @param {{method: string, host: string, path: string, region: string, accessKeyId: string, secretAccessKey: string,
 *          expiresSeconds: number, now?: Date, query?: Record<string,string>, protocol?: string}} o
 * @returns {string} presigned URL
 */
export const presignS3Url = ({ method, host, path, region, accessKeyId, secretAccessKey, expiresSeconds, now = new Date(), query = {}, protocol = "https" }) => {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, ""); // 20130524T000000Z
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${region}/s3/aws4_request`;

  const params = {
    ...query,
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${accessKeyId}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expiresSeconds),
    "X-Amz-SignedHeaders": "host",
  };
  const canonicalQuery = Object.keys(params)
    .sort()
    .map((k) => `${encode(k)}=${encode(params[k])}`)
    .join("&");

  const canonicalPath = encodePath(path);
  const canonicalRequest = [method, canonicalPath, canonicalQuery, `host:${host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");

  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto.createHmac("sha256", kSigning).update(stringToSign).digest("hex");

  return `${protocol}://${host}${canonicalPath}?${canonicalQuery}&X-Amz-Signature=${signature}`;
};
