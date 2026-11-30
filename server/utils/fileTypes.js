// utils/fileTypes.js
// File type detection and limits. The type is decided from the file's own bytes, never from the
// client-supplied name or Content-Type. Anything not on the allow-list is rejected.
import crypto from "crypto";
import { ValidationError } from "./validate.js";

const MB = 1024 * 1024;

export const KIND_LIMITS = Object.freeze({
  IMAGE: 10 * MB,
  VIDEO: 50 * MB,
  AUDIO: 10 * MB,
  DOCUMENT: 20 * MB,
});
export const MAX_UPLOAD_BYTES = 50 * MB;
export const MAX_ATTACHMENTS_PER_MESSAGE = 5;

const startsWith = (buf, bytes, offset = 0) => bytes.every((b, i) => buf[offset + i] === b);
const ascii = (buf, start, end) => buf.subarray(start, end).toString("latin1");

/**
 * @param {Buffer} buf file contents
 * @param {{audioHint?: boolean}} opts WebM and Ogg can hold audio or video; a voice recording says so.
 * @returns {{mime: string, ext: string, kind: "IMAGE"|"VIDEO"|"AUDIO"|"DOCUMENT"}|null}
 */
export const detectFileType = (buf, { audioHint = false } = {}) => {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;

  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: "image/png", ext: "png", kind: "IMAGE" };
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return { mime: "image/jpeg", ext: "jpg", kind: "IMAGE" };
  if (ascii(buf, 0, 6) === "GIF87a" || ascii(buf, 0, 6) === "GIF89a") return { mime: "image/gif", ext: "gif", kind: "IMAGE" };
  if (ascii(buf, 0, 4) === "RIFF" && ascii(buf, 8, 12) === "WEBP") return { mime: "image/webp", ext: "webp", kind: "IMAGE" };
  if (ascii(buf, 0, 5) === "%PDF-") return { mime: "application/pdf", ext: "pdf", kind: "DOCUMENT" };

  if (ascii(buf, 4, 8) === "ftyp") {
    const brand = ascii(buf, 8, 12);
    if (brand === "M4A " || brand === "M4B ") return { mime: "audio/mp4", ext: "m4a", kind: "AUDIO" };
    return { mime: audioHint ? "audio/mp4" : "video/mp4", ext: audioHint ? "m4a" : "mp4", kind: audioHint ? "AUDIO" : "VIDEO" };
  }
  if (startsWith(buf, [0x1a, 0x45, 0xdf, 0xa3])) {
    return audioHint ? { mime: "audio/webm", ext: "weba", kind: "AUDIO" } : { mime: "video/webm", ext: "webm", kind: "VIDEO" };
  }
  if (ascii(buf, 0, 4) === "OggS") return { mime: "audio/ogg", ext: "ogg", kind: "AUDIO" };
  if (ascii(buf, 0, 3) === "ID3" || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return { mime: "audio/mpeg", ext: "mp3", kind: "AUDIO" };
  if (ascii(buf, 0, 4) === "RIFF" && ascii(buf, 8, 12) === "WAVE") return { mime: "audio/wav", ext: "wav", kind: "AUDIO" };

  return null;
};

export const assertWithinLimit = (kind, size) => {
  if (size > KIND_LIMITS[kind]) {
    throw new ValidationError(`That ${kind.toLowerCase()} is too large. The limit is ${Math.round(KIND_LIMITS[kind] / MB)} MB.`);
  }
};

/** Random storage key. The client's file name never influences it. */
export const newStorageKey = (ext) => `attachments/${crypto.randomUUID()}.${ext}`;

/** Only keys this module produces are accepted back, which also rules out path traversal. */
export const isValidStorageKey = (key) => typeof key === "string" && /^attachments\/[0-9a-f-]{36}\.[a-z0-9]{2,5}$/.test(key);

/**
 * Display name only (shown to users, offered as the download name). Strips paths, control characters,
 * and anything that could break a header.
 */
export const sanitizeDisplayName = (name, ext) => {
  let base = String(name ?? "").normalize("NFC");
  base = base.split(/[\\/]/).pop() || "";
  // eslint-disable-next-line no-control-regex
  base = base.replace(/[\u0000-\u001f\u007f"<>:|?*\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
  base = base.replace(/^\.+/, "");
  if (base.length > 100) base = base.slice(0, 100);
  return base || `file.${ext}`;
};

/** Content-Disposition value with an ASCII fallback and an RFC 5987 UTF-8 name. */
export const contentDisposition = (disposition, name) => {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
};

/**
 * Parses a single-range HTTP Range header ("bytes=0-99", "bytes=500-", "bytes=-200").
 * @returns {{start: number, end: number}|null|"invalid"} null when no range was requested
 */
export const parseRange = (header, size) => {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!m || (m[1] === "" && m[2] === "")) return "invalid";
  let start;
  let end;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (suffix === 0) return "invalid";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isSafeInteger(start) || start >= size || end < start) return "invalid";
  return { start, end };
};
