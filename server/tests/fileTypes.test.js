import { test } from "node:test";
import assert from "node:assert/strict";
import { detectFileType, assertWithinLimit, newStorageKey, isValidStorageKey, sanitizeDisplayName, contentDisposition, KIND_LIMITS } from "../utils/fileTypes.js";
import { ValidationError } from "../utils/validate.js";

const pad = (bytes, len = 32) => Buffer.concat([Buffer.from(bytes), Buffer.alloc(len)]);
const text = (s, len = 32) => Buffer.concat([Buffer.from(s, "latin1"), Buffer.alloc(len)]);

test("images, pdf and media are recognised from their bytes", () => {
  assert.deepEqual(detectFileType(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), { mime: "image/png", ext: "png", kind: "IMAGE" });
  assert.equal(detectFileType(pad([0xff, 0xd8, 0xff, 0xe0])).mime, "image/jpeg");
  assert.equal(detectFileType(text("GIF89a")).mime, "image/gif");
  assert.equal(detectFileType(Buffer.concat([text("RIFF", 0), Buffer.alloc(4), text("WEBP", 8)])).mime, "image/webp");
  assert.equal(detectFileType(text("%PDF-1.7")).kind, "DOCUMENT");
  assert.equal(detectFileType(Buffer.concat([Buffer.alloc(4), text("ftypisom", 8)])).mime, "video/mp4");
  assert.equal(detectFileType(Buffer.concat([Buffer.alloc(4), text("ftypM4A ", 8)])).kind, "AUDIO");
  assert.equal(detectFileType(text("OggS")).mime, "audio/ogg");
  assert.equal(detectFileType(text("ID3\x03")).mime, "audio/mpeg");
  assert.equal(detectFileType(Buffer.concat([text("RIFF", 0), Buffer.alloc(4), text("WAVE", 8)])).mime, "audio/wav");
});

test("WebM is video unless the upload is flagged as a voice recording", () => {
  const webm = pad([0x1a, 0x45, 0xdf, 0xa3]);
  assert.equal(detectFileType(webm).kind, "VIDEO");
  assert.deepEqual(detectFileType(webm, { audioHint: true }), { mime: "audio/webm", ext: "weba", kind: "AUDIO" });
});

test("executables, scripts, archives, svg/html and tiny or empty buffers are rejected", () => {
  assert.equal(detectFileType(text("MZ")), null); // Windows executable
  assert.equal(detectFileType(text("\x7fELF")), null);
  assert.equal(detectFileType(text("#!/bin/sh\necho hi")), null);
  assert.equal(detectFileType(text("PK\x03\x04")), null); // zip, docx, jar
  assert.equal(detectFileType(text("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>")), null);
  assert.equal(detectFileType(text("<html><script>alert(1)</script>")), null);
  assert.equal(detectFileType(Buffer.alloc(0)), null);
  assert.equal(detectFileType(Buffer.from([0x89, 0x50])), null);
  assert.equal(detectFileType("not a buffer"), null);
});

test("a file cannot claim to be something else: detection ignores any name or declared type", () => {
  // An executable renamed photo.png is still an executable.
  assert.equal(detectFileType(text("MZ\x90\x00")), null);
  // A PNG is a PNG even if it would be sent as 'evil.exe'.
  assert.equal(detectFileType(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).ext, "png");
});

test("size limits per kind", () => {
  assert.doesNotThrow(() => assertWithinLimit("IMAGE", KIND_LIMITS.IMAGE));
  assert.throws(() => assertWithinLimit("IMAGE", KIND_LIMITS.IMAGE + 1), ValidationError);
  assert.doesNotThrow(() => assertWithinLimit("VIDEO", KIND_LIMITS.VIDEO));
  assert.throws(() => assertWithinLimit("AUDIO", KIND_LIMITS.AUDIO + 1), /audio is too large/);
});

test("storage keys are random, well-formed, and traversal attempts are rejected", () => {
  const a = newStorageKey("png");
  assert.notEqual(a, newStorageKey("png"));
  assert.ok(isValidStorageKey(a));
  for (const bad of ["../etc/passwd", "attachments/../x.png", "/attachments/a.png", "attachments/x.png", `${a}/..`, "attachments/" + "a".repeat(36) + ".PNG", "attachments/..%2f..%2fx", null, 5]) {
    assert.equal(isValidStorageKey(bad), false, String(bad));
  }
});

test("display names drop paths, control characters and bidi tricks, and fall back to a safe default", () => {
  assert.equal(sanitizeDisplayName("../../etc/passwd", "png"), "passwd");
  assert.equal(sanitizeDisplayName("C:\\Users\\me\\cat.png", "png"), "cat.png");
  assert.equal(sanitizeDisplayName('a"b<c>.png', "png"), "abc.png");
  assert.equal(sanitizeDisplayName("evil\u202Egnp.exe", "png"), "evilgnp.exe");
  assert.equal(sanitizeDisplayName("line\nbreak.pdf", "pdf"), "linebreak.pdf");
  assert.equal(sanitizeDisplayName(".hidden", "png"), "hidden");
  assert.equal(sanitizeDisplayName("", "png"), "file.png");
  assert.equal(sanitizeDisplayName(undefined, "pdf"), "file.pdf");
  assert.equal(sanitizeDisplayName("x".repeat(300) + ".png", "png").length, 100);
});

test("content-disposition has an ASCII fallback and an encoded UTF-8 name, with no header injection", () => {
  const h = contentDisposition("attachment", "résumé \"x\".pdf");
  assert.ok(h.startsWith('attachment; filename="r_sum_ _x_.pdf"'));
  assert.ok(h.includes("filename*=UTF-8''r%C3%A9sum%C3%A9%20%22x%22.pdf"));
  assert.ok(!/[\r\n]/.test(contentDisposition("inline", "a\r\nSet-Cookie: x=1")));
});

import { parseRange } from "../utils/fileTypes.js";
test("parseRange handles open, closed and suffix ranges and rejects bad ones", () => {
  assert.equal(parseRange(undefined, 100), null);
  assert.deepEqual(parseRange("bytes=0-9", 100), { start: 0, end: 9 });
  assert.deepEqual(parseRange("bytes=50-", 100), { start: 50, end: 99 });
  assert.deepEqual(parseRange("bytes=-10", 100), { start: 90, end: 99 });
  assert.deepEqual(parseRange("bytes=90-500", 100), { start: 90, end: 99 });
  for (const bad of ["bytes=100-", "bytes=5-2", "bytes=-0", "bytes=-", "items=0-1", "bytes=0-1,5-6", "bytes=a-b"]) assert.equal(parseRange(bad, 100), "invalid", bad);
});
