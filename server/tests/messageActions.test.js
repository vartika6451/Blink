import { test, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { canPin, validateForwardTargets, MAX_PINS_PER_CONVERSATION } from "../utils/messageActionRules.js";
import { ValidationError } from "../utils/validate.js";

const id = (n) => {
  const h = (n % 16).toString(16); // one hex digit, so every id is a valid UUID shape
  return `${h.repeat(8)}-${h.repeat(4)}-4${h.repeat(3)}-8${h.repeat(3)}-${h.repeat(12)}`;
};
const [ME, OTHER, STRANGER] = [1, 2, 3].map(id);
const [DIRECT, GROUP, THIRD] = [4, 5, 6].map(id);
const [M1, MDEL, MEMPTY, MOTHERCONV] = [7, 8, 9, 10].map(id);

test("pin permissions: anyone in a direct chat, only owner/admin in groups", () => {
  assert.equal(canPin("DIRECT", "MEMBER"), true);
  assert.equal(canPin("GROUP", "MEMBER"), false);
  assert.equal(canPin("GROUP", "ADMIN"), true);
  assert.equal(canPin("GROUP", "OWNER"), true);
});

test("forward targets: 1 to 5 distinct strings", () => {
  assert.deepEqual(validateForwardTargets(["a", "a", "b"]), ["a", "b"]);
  for (const bad of [[], "a", null, [1], Array.from({ length: 6 }, (_, i) => String(i))]) assert.throws(() => validateForwardTargets(bad), ValidationError);
});

let db;
let blocked;
let created;
const reset = () => {
  blocked = new Set();
  created = [];
  db = {
    members: [
      { userId: ME, conversationId: DIRECT, role: "MEMBER", type: "DIRECT" },
      { userId: ME, conversationId: GROUP, role: "MEMBER", type: "GROUP" },
      { userId: ME, conversationId: THIRD, role: "OWNER", type: "GROUP" },
      { userId: OTHER, conversationId: DIRECT, role: "MEMBER", type: "DIRECT" },
      { userId: OTHER, conversationId: MOTHERCONV, role: "MEMBER", type: "DIRECT" },
    ],
    messages: [
      { id: M1, conversationId: DIRECT, text: "hello", deletedAt: null },
      { id: MDEL, conversationId: DIRECT, text: "", deletedAt: new Date() },
      { id: MEMPTY, conversationId: DIRECT, text: "", deletedAt: null },
      { id: id(11), conversationId: GROUP, text: "in group", deletedAt: null },
      { id: id(12), conversationId: MOTHERCONV, text: "private", deletedAt: null },
    ],
    pins: [],
    bookmarks: [],
  };
};

const fake = {
  message: { findUnique: async ({ where }) => db.messages.find((m) => m.id === where.id) || null },
  conversationParticipant: {
    findUnique: async ({ where, include }) => {
      const k = where.userId_conversationId;
      const m = db.members.find((x) => x.userId === k.userId && x.conversationId === k.conversationId);
      if (!m) return null;
      return include ? { ...m, conversation: { type: m.type } } : { id: "x" };
    },
  },
  messagePin: {
    deleteMany: async ({ where }) => { db.pins = db.pins.filter((p) => p.messageId !== where.messageId); },
    count: async ({ where }) => db.pins.filter((p) => p.conversationId === where.conversationId).length,
    create: async ({ data }) => {
      if (db.pins.some((p) => p.messageId === data.messageId)) throw Object.assign(new Error("dup"), { code: "P2002" });
      db.pins.push(data);
    },
  },
  messageBookmark: {
    create: async ({ data }) => {
      if (db.bookmarks.some((b) => b.userId === data.userId && b.messageId === data.messageId)) throw Object.assign(new Error("dup"), { code: "P2002" });
      db.bookmarks.push(data);
    },
    deleteMany: async ({ where }) => { db.bookmarks = db.bookmarks.filter((b) => !(b.userId === where.userId && b.messageId === where.messageId)); },
    findMany: async ({ where }) => db.bookmarks.filter((b) => b.userId === where.userId && where.messageId.in.includes(b.messageId)),
  },
};

let svc;
before(async () => {
  mock.module("../config/prisma.js", { namedExports: { prisma: fake } });
  mock.module("../services/access.js", { namedExports: { isUuid: (v) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) } });
  mock.module("../services/friendService.js", {
    namedExports: { assertDirectMessagingAllowed: async (u, c) => { if (blocked.has(c)) throw Object.assign(new Error("blocked"), { status: 403 }); } },
  });
  mock.module("../services/messageService.js", {
    namedExports: { MESSAGE_INCLUDE: {}, createMessage: async (args) => { created.push(args); return { message: { id: id(20 + created.length), ...args }, duplicate: false }; } },
  });
  svc = await import("../services/messageActionService.js");
});
beforeEach(reset);

test("pinning: members can pin in direct chats, are limited to five, unpin works, strangers get 404", async () => {
  assert.deepEqual(await svc.setPinned(ME, M1, true), { conversationId: DIRECT, messageId: M1, pinned: true });
  await svc.setPinned(ME, M1, true); // idempotent
  assert.equal(db.pins.length, 1);
  await svc.setPinned(ME, M1, false);
  assert.equal(db.pins.length, 0);
  await assert.rejects(() => svc.setPinned(STRANGER, M1, true), { status: 404 });
  await assert.rejects(() => svc.setPinned(ME, MDEL, true), { status: 404 });
  await assert.rejects(() => svc.setPinned(ME, "nope", true), { status: 404 });
  db.pins = Array.from({ length: MAX_PINS_PER_CONVERSATION }, (_, i) => ({ messageId: `p${i}`, conversationId: DIRECT }));
  await assert.rejects(() => svc.setPinned(ME, M1, true), { status: 409 });
});

test("in a group, plain members cannot pin or unpin", async () => {
  await assert.rejects(() => svc.setPinned(ME, id(11), true), { status: 403 });
});

test("starring is personal, idempotent, validated, and requires visibility", async () => {
  assert.deepEqual(await svc.setStarred(ME, M1, true), { messageId: M1, starred: true });
  await svc.setStarred(ME, M1, true);
  assert.equal(db.bookmarks.length, 1);
  assert.deepEqual(await svc.starredIdsFor(ME, [M1, MEMPTY]), [M1]);
  assert.deepEqual(await svc.starredIdsFor(OTHER, [M1]), []); // someone else's stars are invisible
  assert.deepEqual(await svc.starredIdsFor(ME, []), []);
  await svc.setStarred(ME, M1, false);
  assert.equal(db.bookmarks.length, 0);
  await assert.rejects(() => svc.setStarred(ME, M1, "yes"), { status: 400 });
  await assert.rejects(() => svc.setStarred(STRANGER, M1, true), { status: 404 });
  await assert.rejects(() => svc.setStarred(ME, id(12), true), { status: 404 }); // a conversation ME is not in
});

test("forwarding copies text to several conversations, marked as forwarded, under the caller's name", async () => {
  const results = await svc.forwardMessage(ME, M1, [GROUP, THIRD]);
  assert.deepEqual(results.map((r) => r.conversationId), [GROUP, THIRD]);
  assert.deepEqual(created.map((c) => [c.senderId, c.conversationId, c.text, c.forwarded]), [[ME, GROUP, "hello", true], [ME, THIRD, "hello", true]]);
});

test("forwarding is all-or-nothing: one bad target means nothing is sent", async () => {
  await assert.rejects(() => svc.forwardMessage(ME, M1, [GROUP, MOTHERCONV]), { status: 404 }); // not a member of the second
  assert.equal(created.length, 0);
  blocked.add(GROUP);
  await assert.rejects(() => svc.forwardMessage(ME, M1, [THIRD, GROUP]), { status: 403 });
  assert.equal(created.length, 0);
});

test("forwarding rejects messages the caller cannot see, deleted ones, and attachment-only ones", async () => {
  await assert.rejects(() => svc.forwardMessage(STRANGER, M1, [GROUP]), { status: 404 });
  await assert.rejects(() => svc.forwardMessage(ME, id(12), [GROUP]), { status: 404 });
  await assert.rejects(() => svc.forwardMessage(ME, MDEL, [GROUP]), { status: 404 });
  await assert.rejects(() => svc.forwardMessage(ME, MEMPTY, [GROUP]), { status: 400 });
  await assert.rejects(() => svc.forwardMessage(ME, M1, ["not-a-uuid"]), { status: 404 });
  await assert.rejects(() => svc.forwardMessage(ME, M1, []), { status: 400 });
});
