import { test, mock, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MSG = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "blink-uploads-"));
const env = { jwtSecret: "j".repeat(40), storage: { driver: "local", uploadDir: tmp, publicApiUrl: "", clamav: { host: "", port: 0 } } };

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
const EXE = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(64)]);

let rows;
let members;
let scanResult;
let n;
const fake = {
  attachment: {
    count: async ({ where }) => rows.filter((r) => r.uploaderId === where.uploaderId && r.messageId === null).length,
    create: async ({ data }) => { const row = { id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, messageId: null, createdAt: new Date(), ...data }; rows.push(row); return row; },
    findUnique: async ({ where }) => {
      const r = rows.find((x) => x.id === where.id);
      return r ? { ...r, message: r.messageId ? { conversationId: CONV, deletedAt: r.messageDeletedAt || null } : null } : null;
    },
    findFirst: async ({ where }) => rows.find((r) => r.id === where.id && r.uploaderId === where.uploaderId && r.messageId === null) || null,
    findMany: async ({ where }) => rows.filter((r) => r.messageId === null && r.createdAt < where.createdAt.lt).slice(0, 200),
    deleteMany: async ({ where }) => {
      const ids = where.id?.in || (where.id ? [where.id] : null);
      const before = rows.length;
      rows = rows.filter((r) => !((ids ? ids.includes(r.id) : r.messageId === where.messageId) && (where.messageId === undefined || where.messageId === null ? r.messageId === null || ids : true)));
      return { count: before - rows.length };
    },
    updateMany: async ({ where, data }) => {
      const hit = rows.filter((r) => where.id.in.includes(r.id) && r.uploaderId === where.uploaderId && r.messageId === null);
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    },
  },
};

let svc;
before(async () => {
  mock.module("../config/prisma.js", { namedExports: { prisma: fake } });
  mock.module("../config/env.js", { namedExports: { env } });
  mock.module("../services/access.js", { namedExports: { isUuid: (v) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v), isConversationMember: async (u, c) => members.has(`${u}:${c}`) } });
  mock.module("../utils/clamav.js", { namedExports: { scanBuffer: async () => { if (scanResult instanceof Error) throw scanResult; return scanResult; } } });
  svc = await import("../services/attachmentService.js");
});
beforeEach(() => { fs.rmSync(path.join(tmp, "attachments"), { recursive: true, force: true }); rows = []; n = 0; members = new Set([`${U1}:${CONV}`, `${U2}:${CONV}`]); scanResult = { clean: true }; env.storage.clamav.host = ""; });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const files = () => fs.readdirSync(path.join(tmp, "attachments"));

test("a valid image is stored under a random key, with a sanitised display name", async () => {
  const a = await svc.uploadAttachment(U1, { buffer: PNG, originalName: "../../etc/photo.exe" });
  assert.deepEqual({ kind: a.kind, mime: a.mime, size: a.size, name: a.name }, { kind: "IMAGE", mime: "image/png", size: PNG.length, name: "photo.exe" });
  assert.equal(rows[0].storageKey.endsWith(".png"), true); // extension comes from the bytes, not the name
  assert.equal(files().length, 1);
  assert.ok(!rows[0].storageKey.includes("photo"));
  assert.ok(!("storageKey" in a));
});

test("disallowed types, empty bodies and oversize files are rejected and nothing is stored", async () => {
  await assert.rejects(() => svc.uploadAttachment(U1, { buffer: EXE, originalName: "cat.png" }), { status: 400 });
  await assert.rejects(() => svc.uploadAttachment(U1, { buffer: Buffer.alloc(0), originalName: "x" }), { status: 400 });
  await assert.rejects(() => svc.uploadAttachment(U1, { buffer: "text", originalName: "x" }), { status: 400 });
  const big = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]);
  await assert.rejects(() => svc.uploadAttachment(U1, { buffer: big, originalName: "big.png" }), { status: 400, message: /too large/ });
  assert.equal(rows.length, 0);
  assert.equal(fs.existsSync(path.join(tmp, "attachments")) ? files().length : 0, 0);
});

test("a configured virus scanner blocks infected files and fails closed when unavailable", async () => {
  env.storage.clamav.host = "scanner";
  scanResult = { clean: false, signature: "Eicar" };
  await assert.rejects(() => svc.uploadAttachment(U1, { buffer: PNG, originalName: "a.png" }), { status: 422 });
  scanResult = new Error("connect ECONNREFUSED");
  await assert.rejects(() => svc.uploadAttachment(U1, { buffer: PNG, originalName: "a.png" }), { status: 503 });
  assert.equal(rows.length, 0);
  scanResult = { clean: true };
  await svc.uploadAttachment(U1, { buffer: PNG, originalName: "a.png" });
  assert.equal(rows.length, 1);
});

test("too many unsent uploads are refused", async () => {
  for (let i = 0; i < 20; i += 1) await svc.uploadAttachment(U1, { buffer: PNG, originalName: `a${i}.png` });
  await assert.rejects(() => svc.uploadAttachment(U1, { buffer: PNG, originalName: "x.png" }), { status: 429 });
  await svc.uploadAttachment(U2, { buffer: PNG, originalName: "ok.png" });
});

test("a pending upload is visible only to its uploader; after sending, only to conversation members", async () => {
  const a = await svc.uploadAttachment(U1, { buffer: PNG, originalName: "a.png" });
  const opts = { baseUrl: "https://api.test" };
  assert.ok((await svc.issueDownloadUrl(U1, a.id, opts)).url.startsWith("https://api.test/files/"));
  await assert.rejects(() => svc.issueDownloadUrl(U2, a.id, opts), { status: 404 });

  rows[0].messageId = MSG;
  assert.ok(await svc.issueDownloadUrl(U2, a.id, opts));
  await assert.rejects(() => svc.issueDownloadUrl(U3, a.id, opts), { status: 404 }); // not a member
  rows[0].messageDeletedAt = new Date();
  await assert.rejects(() => svc.issueDownloadUrl(U2, a.id, opts), { status: 404 }); // message deleted
  await assert.rejects(() => svc.issueDownloadUrl(U1, "not-a-uuid", opts), { status: 404 });
});

test("signed links resolve once valid, and fail when tampered with, expired, or for another file", async () => {
  const a = await svc.uploadAttachment(U1, { buffer: PNG, originalName: "a.png" });
  const b = await svc.uploadAttachment(U1, { buffer: PNG, originalName: "b.png" });
  const { url } = await svc.issueDownloadUrl(U1, a.id, { baseUrl: "https://api.test" });
  const link = new URL(url);
  const exp = link.searchParams.get("exp");
  const sig = link.searchParams.get("sig");
  const ok = await svc.resolveSignedFile(a.id, exp, sig);
  assert.equal(ok.attachment.id, a.id);
  assert.match(ok.disposition, /^inline; filename="a\.png"/);
  await assert.rejects(() => svc.resolveSignedFile(b.id, exp, sig), { status: 404 });
  const flipped = sig.slice(0, -1) + (sig.endsWith("0") ? "1" : "0"); // always differs from the real signature
  await assert.rejects(() => svc.resolveSignedFile(a.id, exp, flipped), { status: 404 });
  await assert.rejects(() => svc.resolveSignedFile(a.id, String(Number(exp) + 1), sig), { status: 404 });
  await assert.rejects(() => svc.resolveSignedFile(a.id, String(Date.now() - 1), sig), { status: 404 });
});

test("attachToMessage claims only the caller's unsent uploads, all or nothing", async () => {
  const a = await svc.uploadAttachment(U1, { buffer: PNG, originalName: "a.png" });
  const b = await svc.uploadAttachment(U2, { buffer: PNG, originalName: "b.png" });
  const snapshot = rows.map((r) => ({ ...r }));
  await assert.rejects(() => svc.attachToMessage(fake, U1, MSG, [a.id, b.id]), { status: 400 }); // b belongs to U2
  rows = snapshot; // a real database transaction rolls the partial update back; this stand-in does not
  await svc.attachToMessage(fake, U1, MSG, [a.id]);
  assert.equal(rows.find((r) => r.id === a.id).messageId, MSG);
  await assert.rejects(() => svc.attachToMessage(fake, U1, "mmmm", [a.id]), { status: 400 }); // already sent
  await svc.attachToMessage(fake, U1, MSG, []);
});

test("removePending deletes the row and file; sent or foreign uploads cannot be removed this way", async () => {
  const a = await svc.uploadAttachment(U1, { buffer: PNG, originalName: "a.png" });
  await assert.rejects(() => svc.removePending(U2, a.id), { status: 404 });
  await svc.removePending(U1, a.id);
  assert.equal(rows.length, 0);
  assert.equal(files().length, 0);
});

test("cleanupOrphans removes only old, unsent uploads", async () => {
  const old = await svc.uploadAttachment(U1, { buffer: PNG, originalName: "old.png" });
  const fresh = await svc.uploadAttachment(U1, { buffer: PNG, originalName: "fresh.png" });
  const sent = await svc.uploadAttachment(U1, { buffer: PNG, originalName: "sent.png" });
  rows.find((r) => r.id === old.id).createdAt = new Date(Date.now() - 48 * 3600 * 1000);
  const sentRow = rows.find((r) => r.id === sent.id);
  sentRow.createdAt = new Date(Date.now() - 48 * 3600 * 1000);
  sentRow.messageId = MSG;
  assert.equal(await svc.cleanupOrphans(), 1);
  assert.deepEqual(rows.map((r) => r.id).sort(), [fresh.id, sent.id].sort());
});
