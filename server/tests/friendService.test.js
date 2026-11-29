// Logic tests against an in-memory stand-in for Prisma (not SQL behaviour).
import { test, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { orderedPair } from "../utils/friendUtils.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const BOT = "44444444-4444-4444-8444-444444444444";

let db;
let n;
const reset = () => {
  n = 0;
  db = {
    users: [
      { id: A, name: "A", username: "a", email: "a@x.io" },
      { id: B, name: "B", username: "b", email: "b@x.io" },
      { id: C, name: "C", username: "c", email: "c@x.io" },
      { id: BOT, name: "Jarvis", username: "jarvis", email: "jarvis@blink.ai" },
    ],
    requests: [],
    friendships: [],
    blocks: [],
    members: [],
    groups: [],
  };
};
const id = () => `99999999-9999-4999-8999-${String(++n).padStart(12, "0")}`;
const match = (obj, where) => Object.entries(where).every(([k, v]) => (v && typeof v === "object" && !(v instanceof Date) ? false : obj[k] === v));

const fake = {
  user: { findUnique: async ({ where }) => db.users.find((u) => u.id === where.id) || null },
  userBlock: {
    findFirst: async ({ where }) => db.blocks.find((b) => where.OR.some((w) => match(b, w))) || null,
    upsert: async ({ where, create }) => {
      const k = where.blockerId_blockedId;
      if (!db.blocks.some((b) => b.blockerId === k.blockerId && b.blockedId === k.blockedId)) db.blocks.push({ id: id(), ...create });
    },
    deleteMany: async ({ where }) => { db.blocks = db.blocks.filter((b) => !match(b, where)); },
  },
  friendship: {
    findUnique: async ({ where }) => {
      const k = where.userAId_userBId;
      return db.friendships.find((f) => f.userAId === k.userAId && f.userBId === k.userBId) || null;
    },
    create: async ({ data }) => {
      if (db.friendships.some((f) => f.userAId === data.userAId && f.userBId === data.userBId)) throw Object.assign(new Error("dup"), { code: "P2002" });
      db.friendships.push({ id: id(), ...data });
    },
    deleteMany: async ({ where }) => {
      const before = db.friendships.length;
      db.friendships = db.friendships.filter((f) => !match(f, where));
      return { count: before - db.friendships.length };
    },
  },
  friendRequest: {
    findUnique: async ({ where }) => {
      if (where.id) return db.requests.find((r) => r.id === where.id) || null;
      const k = where.senderId_receiverId;
      return db.requests.find((r) => r.senderId === k.senderId && r.receiverId === k.receiverId) || null;
    },
    upsert: async ({ where, create, update }) => {
      const k = where.senderId_receiverId;
      const ex = db.requests.find((r) => r.senderId === k.senderId && r.receiverId === k.receiverId);
      if (ex) return Object.assign(ex, update);
      const row = { id: id(), status: "PENDING", createdAt: new Date(), ...create };
      db.requests.push(row);
      return row;
    },
    updateMany: async ({ where, data }) => {
      const rows = db.requests.filter((r) => match(r, where));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
    deleteMany: async ({ where }) => {
      const before = db.requests.length;
      db.requests = db.requests.filter((r) => !where.OR.some((w) => match(r, w)));
      return { count: before - db.requests.length };
    },
  },
  conversationParticipant: {
    findMany: async ({ where }) =>
      db.members
        .filter((m) => m.conversationId === where.conversationId)
        .map((m) => ({ ...m, conversation: { type: db.groups?.includes(m.conversationId) ? "GROUP" : "DIRECT" } })),
  },
  $transaction: async (arg) => (typeof arg === "function" ? arg(fake) : Promise.all(arg)),
};

let svc;
before(async () => {
  mock.module("../config/prisma.js", { namedExports: { prisma: fake } });
  svc = await import("../services/friendService.js");
});
beforeEach(reset);

test("orderedPair is order-independent", () => {
  assert.deepEqual(orderedPair(B, A), [A, B]);
  assert.deepEqual(orderedPair(A, B), [A, B]);
});

test("request then accept creates exactly one friendship", async () => {
  const sent = await svc.sendFriendRequest(A, B);
  assert.equal(sent.status, "PENDING");
  await assert.rejects(() => svc.sendFriendRequest(A, B), { status: 409 });
  const accepted = await svc.respondToRequest(B, sent.request.id, true);
  assert.equal(accepted.status, "ACCEPTED");
  assert.equal(db.friendships.length, 1);
  assert.deepEqual([db.friendships[0].userAId, db.friendships[0].userBId], [A, B]);
  await assert.rejects(() => svc.sendFriendRequest(B, A), { status: 409 });
});

test("only the receiver can accept, and only once", async () => {
  const { request } = await svc.sendFriendRequest(A, B);
  await assert.rejects(() => svc.respondToRequest(A, request.id, true), { status: 404 });
  await assert.rejects(() => svc.respondToRequest(C, request.id, true), { status: 404 });
  await svc.respondToRequest(B, request.id, true);
  await assert.rejects(() => svc.respondToRequest(B, request.id, true), { status: 404 });
  assert.equal(db.friendships.length, 1);
});

test("a request sent back to someone who already asked you accepts theirs", async () => {
  await svc.sendFriendRequest(A, B);
  const back = await svc.sendFriendRequest(B, A);
  assert.equal(back.status, "ACCEPTED");
  assert.equal(db.friendships.length, 1);
});

test("declined requests can be sent again", async () => {
  const { request } = await svc.sendFriendRequest(A, B);
  await svc.respondToRequest(B, request.id, false);
  const again = await svc.sendFriendRequest(A, B);
  assert.equal(again.status, "PENDING");
  assert.equal(db.requests[0].status, "PENDING");
});

test("only the sender can cancel a pending request", async () => {
  const { request } = await svc.sendFriendRequest(A, B);
  await assert.rejects(() => svc.cancelFriendRequest(B, request.id), { status: 404 });
  await svc.cancelFriendRequest(A, request.id);
  assert.equal(db.requests[0].status, "CANCELLED");
});

test("self, unknown, malformed ids and bots are rejected as not found", async () => {
  await assert.rejects(() => svc.sendFriendRequest(A, A), { status: 404 });
  await assert.rejects(() => svc.sendFriendRequest(A, "nope"), { status: 404 });
  await assert.rejects(() => svc.sendFriendRequest(A, "55555555-5555-4555-8555-555555555555"), { status: 404 });
  await assert.rejects(() => svc.sendFriendRequest(A, BOT), { status: 404 });
});

test("blocking removes the friendship and pending requests, and hides both users from each other", async () => {
  const { request } = await svc.sendFriendRequest(A, B);
  await svc.respondToRequest(B, request.id, true);
  await svc.blockUser(A, B);
  assert.equal(db.friendships.length, 0);
  assert.equal(db.requests.length, 0);
  await assert.rejects(() => svc.sendFriendRequest(A, B), { status: 404 });
  await assert.rejects(() => svc.sendFriendRequest(B, A), { status: 404 });
  await svc.unblockUser(A, B);
  const again = await svc.sendFriendRequest(B, A);
  assert.equal(again.status, "PENDING");
});

test("a block stops accepting an already pending request", async () => {
  const { request } = await svc.sendFriendRequest(A, B);
  db.blocks.push({ id: id(), blockerId: B, blockedId: A });
  await assert.rejects(() => svc.respondToRequest(B, request.id, true), { status: 404 });
  assert.equal(db.friendships.length, 0);
});

test("removeFriend deletes the friendship and clears request history", async () => {
  const { request } = await svc.sendFriendRequest(A, B);
  await svc.respondToRequest(B, request.id, true);
  await svc.removeFriend(B, A);
  assert.equal(db.friendships.length, 0);
  assert.equal(db.requests.length, 0);
  await assert.rejects(() => svc.removeFriend(B, A), { status: 404 });
});

test("direct conversations are closed between blocked users; groups are not", async () => {
  const conv = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  db.members = [
    { conversationId: conv, userId: A },
    { conversationId: conv, userId: B },
  ];
  await svc.assertDirectMessagingAllowed(A, conv);
  db.blocks.push({ id: id(), blockerId: B, blockedId: A });
  await assert.rejects(() => svc.assertDirectMessagingAllowed(A, conv), { status: 403 });
  await assert.rejects(() => svc.assertDirectMessagingAllowed(B, conv), { status: 403 });
  db.members.push({ conversationId: conv, userId: C });
  await svc.assertDirectMessagingAllowed(A, conv);
});

test("a two-person GROUP is not treated as a direct conversation", async () => {
  const conv = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  db.members = [
    { conversationId: conv, userId: A },
    { conversationId: conv, userId: B },
  ];
  db.groups = [conv];
  db.blocks.push({ id: id(), blockerId: B, blockedId: A });
  await svc.assertDirectMessagingAllowed(A, conv);
});
