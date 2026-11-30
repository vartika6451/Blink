// services/storage.js
// Object storage behind one small interface. Files are never public: they are read through
// short-lived signed URLs after an authorization check.
//   local  development: files on disk, served by this API via signed links
//   s3     S3-compatible (AWS S3, Cloudflare R2, MinIO): private bucket, presigned URLs
import fs from "fs";
import path from "path";
import { env } from "../config/env.js";
import { isValidStorageKey } from "../utils/fileTypes.js";
import { presignS3Url } from "../utils/signing.js";

const assertKey = (key) => {
  if (!isValidStorageKey(key)) throw new Error("Invalid storage key");
};

const createLocalStorage = (uploadDir) => {
  const root = path.resolve(uploadDir);
  const resolveKey = (key) => {
    assertKey(key);
    const full = path.resolve(root, key);
    if (!full.startsWith(root + path.sep)) throw new Error("Invalid storage key"); // defence in depth against traversal
    return full;
  };
  return {
    name: "local",
    async put(key, buffer) {
      const full = resolveKey(key);
      await fs.promises.mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
      await fs.promises.writeFile(full, buffer, { flag: "wx", mode: 0o600 }); // never overwrite
    },
    async stat(key) {
      return fs.promises.stat(resolveKey(key));
    },
    createReadStream(key, range) {
      return fs.createReadStream(resolveKey(key), range ? { start: range.start, end: range.end } : undefined);
    },
    async delete(key) {
      await fs.promises.rm(resolveKey(key), { force: true });
    },
  };
};

export const createS3Storage = ({ endpoint, region, bucket, accessKeyId, secretAccessKey, pathStyle }) => {
  const url = new URL(endpoint);
  const target = (key) =>
    pathStyle
      ? { host: url.host, path: `/${bucket}/${key}` }
      : { host: `${bucket}.${url.host}`, path: `/${key}` };
  const sign = (method, key, expiresSeconds, query) =>
    presignS3Url({ method, ...target(key), region, accessKeyId, secretAccessKey, expiresSeconds, query, protocol: url.protocol.replace(":", "") });

  return {
    name: "s3",
    async put(key, buffer, mime) {
      assertKey(key);
      const res = await fetch(sign("PUT", key, 300), { method: "PUT", body: buffer, headers: { "Content-Type": mime } });
      if (!res.ok) throw new Error(`Object storage upload failed (${res.status})`);
    },
    async delete(key) {
      assertKey(key);
      const res = await fetch(sign("DELETE", key, 300), { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error(`Object storage delete failed (${res.status})`);
    },
    /** Short-lived link the browser can fetch directly. The response headers are pinned by signed query parameters. */
    signedUrl(key, { mime, disposition, expiresSeconds = 300 }) {
      assertKey(key);
      return sign("GET", key, expiresSeconds, { "response-content-type": mime, "response-content-disposition": disposition });
    },
  };
};

let instance;
export const getStorage = () => {
  if (!instance) {
    instance = env.storage.driver === "s3" ? createS3Storage(env.storage.s3) : createLocalStorage(env.storage.uploadDir);
  }
  return instance;
};

export { createLocalStorage };
