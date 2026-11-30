// Service-level tests against a small in-memory stand-in for Prisma.
// They verify service logic (authorization, idempotency, error mapping), NOT SQL behaviour.
// Real database behaviour must be checked with the integration suite against PostgreSQL.
import { test, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";
const C1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const C2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let db;
let seq;
const reset = () => {
  seq = 0;
  db = {
    messages: [],
    reactions: [],
    members: [
      { userId: U1, conversationId: C1, lastReadAt: new Date(0) },
      { userId: U2, conversationId: C1, lastReadAt: new Date(0) },
      { userId: U3, conversationId: C2, lastReadAt: new Date(0) },
    ],
  };
};
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

const withRelations = (m) =>
  m && {
    ...m,
    sender: { id: m.senderId, name: `n-${m.senderId.slice(0, 2)}`, username: "u" },
    replyTo: m.replyToId ? { ...db.messages.find((x) => x.id === m.replyToId), sender: { name: "r" } } : null,
    reactions: db.reactions.filter((r) => r.messageId === m.id).map(({ emoji, userId }) => ({ emoji, userId })),
  };

const uniqueError = () => Object.assign(new Error("unique"), { code: "P2002" });

const fakePrisma = {
  message: {
    findUnique: async ({ where }) => {
      if (where.senderId_clientId) {
        const { senderId, clientId } = where.senderId_clientId;
        return withRelations(db.messages.find((m) => m.senderId === senderId && m.clientId === clientId)) || null;
      }
      return withRelations(db.messages.find((m) => m.id === where.id)) || null;
    },
    findFirst: async ({ where }) =>
      db.messages.find((m) => m.id === where.id && m.conversationId === where.conversationId) || null,
    create: async ({ data }) => {
      if (data.clientId && db.messages.some((m) => m.senderId === data.senderId && m.clientId === data.clientId)) {
        throw uniqueError();
      }
      const row = { id: uuid(), createdAt: new Date(), editedAt: null, deletedAt: null, fileUrl: null, clientId: null, replyToId: null, ...data };
      db.messages.push(row);
      return withRelations(row);
    },
    update: async ({ where, data }) => {
      const row = db.messages.find((m) => m.id === where.id);
      Object.assign(row, data);
      return withRelations(row);
    },
  },
  conversation: { update: async () => ({}) },
  conversationParticipant: {
    findUnique: async ({ where }) => {
      const { userId, conversationId } = where.userId_conversationId;
      const r = db.members.find((m) => m.userId === userId && m.conversationId === conversationId);
      return r ? { id: "x" } : null;
    },
    updateMany: async ({ where, data }) => {
      const rows = db.members.filter((m) => m.userId === where.userId && m.conversationId === where.conversationId);
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
  },
  messageReaction: {
    findUnique: async ({ where }) => {
      const k = where.messageId_userId_emoji;
      return db.reactions.find((r) => r.messageId === k.messageId && r.userId === k.userId && r.emoji === k.emoji) || null;
    },
    create: async ({ data }) => {
      db.reactions.push({ ...data, createdAt: new Date() });
      return data;
    },
    deleteMany: async ({ where }) => {
      const before = db.reactions.length;
      db.reactions = db.reactions.filter((r) => !(r.messageId === where.messageId && r.userId === where.userId && r.emoji === where.emoji));
      return { count: before - db.reactions.length };
    },
    findMany: async ({ where }) => db.reactions.filter((r) => r.messageId === where.messageId),
  },
  $transaction: async (ops) => Promise.all(ops),
};

let svc;
before(async () => {
  mock.module("../config/prisma.js", { namedExports: { prisma: fakePrisma } });
  mock.module("../services/expiryService.js", { namedExports: { expiryFor: async () => null } });
  mock.module("../services/attachmentService.js", { namedExports: { attachToMessage: async () => {}, deleteForMessage: async () => {} } });
  svc = await import("../services/messageService.js");
});
beforeEach(reset);

test("createMessage stores a message and marks it read for the sender", async () => {
  const { message, duplicate } = await svc.createMessage({ senderId: U1, conversationId: C1, text: "hi", clientId: "client-0001" });
  assert.equal(duplicate, false);
  assert.equal(message.text, "hi");
  assert.ok(db.members.find((m) => m.userId === U1).lastReadAt.getTime() > 0);
  assert.equal(db.members.find((m) => m.userId === U2).lastReadAt.getTime(), 0);
});

test("createMessage is idempotent for the same sender and clientId", async () => {
  const a = await svc.createMessage({ senderId: U1, conversationId: C1, text: "hi", clientId: "client-0001" });
  const b = await svc.createMessage({ senderId: U1, conversationId: C1, text: "hi", clientId: "client-0001" });
  assert.equal(b.duplicate, true);
  assert.equal(b.message.id, a.message.id);
  assert.equal(db.messages.length, 1);
});

test("createMessage returns the winner when a concurrent insert hits the unique constraint", async () => {
  const original = fakePrisma.message.findUnique;
  let first = true;
  fakePrisma.message.findUnique = async (args) => {
    // First lookup (pre-check) sees nothing; the insert then loses the race.
    if (first && args.where.senderId_clientId) {
      first = false;
      db.messages.push({ id: uuid(), senderId: U1, conversationId: C1, text: "winner", clientId: "client-race1", createdAt: new Date(), deletedAt: null, editedAt: null });
      return null;
    }
    return original(args);
  };
  try {
    const r = await svc.createMessage({ senderId: U1, conversationId: C1, text: "loser", clientId: "client-race1" });
    assert.equal(r.duplicate, true);
    assert.equal(r.message.text, "winner");
    assert.equal(db.messages.length, 1);
  } finally {
    fakePrisma.message.findUnique = original;
  }
});

test("createMessage rejects reusing a clientId for another conversation", async () => {
  await svc.createMessage({ senderId: U1, conversationId: C1, text: "hi", clientId: "client-0001" });
  await assert.rejects(() => svc.createMessage({ senderId: U1, conversationId: C2, text: "x", clientId: "client-0001" }), { status: 400 });
});

test("createMessage rejects a reply target from another conversation", async () => {
  const other = await svc.createMessage({ senderId: U3, conversationId: C2, text: "elsewhere" });
  await assert.rejects(() => svc.createMessage({ senderId: U1, conversationId: C1, text: "re", replyToId: other.message.id }), { status: 400 });
  const own = await svc.createMessage({ senderId: U2, conversationId: C1, text: "mine" });
  const reply = await svc.createMessage({ senderId: U1, conversationId: C1, text: "re", replyToId: own.message.id });
  assert.equal(reply.message.replyTo.text, "mine");
});

test("editMessage: author can edit, others and non-members get 404", async () => {
  const { message } = await svc.createMessage({ senderId: U1, conversationId: C1, text: "old" });
  const edited = await svc.editMessage(U1, message.id, "new");
  assert.equal(edited.text, "new");
  assert.ok(edited.editedAt);
  await assert.rejects(() => svc.editMessage(U2, message.id, "hijack"), { status: 404 });
  await assert.rejects(() => svc.editMessage(U3, message.id, "hijack"), { status: 404 });
  await assert.rejects(() => svc.editMessage(U1, "not-a-uuid", "x"), { status: 404 });
});

test("editMessage fails if the author is no longer a member", async () => {
  const { message } = await svc.createMessage({ senderId: U1, conversationId: C1, text: "old" });
  db.members = db.members.filter((m) => m.userId !== U1);
  await assert.rejects(() => svc.editMessage(U1, message.id, "new"), { status: 404 });
});

test("deleteMessage soft-deletes, blanks the text, and blocks further edits", async () => {
  const { message } = await svc.createMessage({ senderId: U1, conversationId: C1, text: "secret" });
  const deleted = await svc.deleteMessage(U1, message.id);
  assert.ok(deleted.deletedAt);
  assert.equal(db.messages[0].text, "");
  await assert.rejects(() => svc.editMessage(U1, message.id, "undelete"), { status: 404 });
  await assert.rejects(() => svc.deleteMessage(U2, message.id), { status: 404 });
});

test("toggleReaction adds, groups and removes reactions; non-members get 404", async () => {
  const { message } = await svc.createMessage({ senderId: U1, conversationId: C1, text: "hi" });
  let r = await svc.toggleReaction(U2, message.id, "👍");
  assert.deepEqual(r.reactions, [{ emoji: "👍", userIds: [U2] }]);
  r = await svc.toggleReaction(U1, message.id, "👍");
  assert.deepEqual(r.reactions, [{ emoji: "👍", userIds: [U2, U1] }]);
  r = await svc.toggleReaction(U2, message.id, "👍");
  assert.deepEqual(r.reactions, [{ emoji: "👍", userIds: [U1] }]);
  await assert.rejects(() => svc.toggleReaction(U3, message.id, "👍"), { status: 404 });
  await assert.rejects(() => svc.toggleReaction(U1, message.id, "not emoji"), { status: 400 });
});

test("markConversationRead updates lastReadAt and rejects non-members", async () => {
  const at = await svc.markConversationRead(U2, C1);
  assert.equal(db.members.find((m) => m.userId === U2).lastReadAt.getTime(), at.getTime());
  await assert.rejects(() => svc.markConversationRead(U3, C1), { status: 404 });
});
