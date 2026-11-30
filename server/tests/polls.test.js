import { test, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { validatePollInput, validateVote, pollQuestionText } from "../utils/pollRules.js";
import { serializePoll } from "../utils/messageFormat.js";
import { ValidationError } from "../utils/validate.js";

test("poll input: trims, limits, and rejects duplicate or too few options", () => {
  assert.deepEqual(validatePollInput({ question: "  Lunch   where? ", options: [" Pizza ", "Sushi", "  "], multiple: true }), { question: "Lunch where?", options: ["Pizza", "Sushi"], multiple: true });
  assert.equal(validatePollInput({ question: "Q", options: ["a", "b"] }).multiple, false);
  const bad = [
    null, {}, { question: "", options: ["a", "b"] }, { question: "x".repeat(201), options: ["a", "b"] },
    { question: "Q", options: ["a"] }, { question: "Q", options: ["a", "A"] }, { question: "Q", options: ["a", "b", "c", "d", "e", "f", "g"] },
    { question: "Q", options: ["a", "x".repeat(81)] }, { question: "Q", options: "ab" }, { question: "Q", options: ["a", 2] }, { question: "Q", options: ["a", "b"], multiple: "yes" },
  ];
  for (const b of bad) assert.throws(() => validatePollInput(b), ValidationError, JSON.stringify(b)?.slice(0, 50));
});

test("votes: one choice unless multiple, only real options, empty withdraws", () => {
  const ctx = { multiple: false, validOptionIds: ["a", "b", "c"] };
  assert.deepEqual(validateVote(["a"], ctx), ["a"]);
  assert.deepEqual(validateVote([], ctx), []);
  assert.deepEqual(validateVote(["a", "a"], ctx), ["a"]);
  assert.throws(() => validateVote(["a", "b"], ctx), ValidationError);
  assert.throws(() => validateVote(["zzz"], ctx), ValidationError);
  assert.throws(() => validateVote("a", ctx), ValidationError);
  assert.deepEqual(validateVote(["a", "b"], { ...ctx, multiple: true }), ["a", "b"]);
});

test("serializePoll lists who chose each option", () => {
  assert.equal(serializePoll(null), null);
  assert.deepEqual(serializePoll({ id: "p", question: "Q", multiple: false, closedAt: new Date(), options: [{ id: "o1", text: "A", votes: [{ userId: "u1" }] }, { id: "o2", text: "B" }] }),
    { id: "p", question: "Q", multiple: false, closed: true, options: [{ id: "o1", text: "A", userIds: ["u1"] }, { id: "o2", text: "B", userIds: [] }] });
  assert.equal(pollQuestionText("Q"), "📊 Q");
});

const id = (n) => { const h = (n % 16).toString(16); return `${h.repeat(8)}-${h.repeat(4)}-4${h.repeat(3)}-8${h.repeat(3)}-${h.repeat(12)}`; };
const [ME, OTHER, STRANGER] = [1, 2, 3].map(id);
const CONV = id(4), POLL = id(5), MSG = id(6), OPT_A = id(7), OPT_B = id(8);

let db;
let created;
let blocked;
const pollView = () => ({
  id: POLL, question: "Q", multiple: db.multiple, closedAt: db.closedAt, message: { id: MSG, senderId: OTHER, conversationId: CONV, deletedAt: db.deleted ? new Date() : null },
  options: [{ id: OPT_A, text: "A", votes: db.votes.filter((v) => v.optionId === OPT_A) }, { id: OPT_B, text: "B", votes: db.votes.filter((v) => v.optionId === OPT_B) }],
});
const fake = {
  poll: {
    findUnique: async ({ where }) => (where.id === POLL ? pollView() : null),
    update: async ({ data }) => { Object.assign(db, data); },
  },
  pollVote: {
    deleteMany: async ({ where }) => { db.votes = db.votes.filter((v) => !(v.userId === where.userId && where.optionId.in.includes(v.optionId))); },
    createMany: async ({ data }) => { data.forEach((d) => db.votes.push(d)); },
  },
  $transaction: async (fn) => fn(fake),
};
let svc;
before(async () => {
  mock.module("../config/prisma.js", { namedExports: { prisma: fake } });
  mock.module("../services/access.js", { namedExports: { isUuid: (v) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v), isConversationMember: async (u, c) => [ME, OTHER].includes(u) && c === CONV } });
  mock.module("../services/friendService.js", { namedExports: { assertDirectMessagingAllowed: async () => { if (blocked) throw Object.assign(new Error("blocked"), { status: 403 }); } } });
  mock.module("../services/messageService.js", { namedExports: { createMessage: async (a) => { created.push(a); return { message: { id: MSG, ...a }, duplicate: false }; } } });
  svc = await import("../services/pollService.js");
});
beforeEach(() => { db = { votes: [], multiple: false, closedAt: null, deleted: false }; created = []; blocked = false; });

test("creating a poll posts a message with the question and validated options", async () => {
  await svc.createPoll(ME, { conversationId: CONV, question: "Lunch?", options: ["Pizza", "Sushi"], multiple: false, clientId: null });
  assert.equal(created[0].text, "📊 Lunch?");
  assert.deepEqual(created[0].poll, { question: "Lunch?", options: ["Pizza", "Sushi"], multiple: false });
  await assert.rejects(() => svc.createPoll(STRANGER, { conversationId: CONV, question: "Q", options: ["a", "b"] }), { status: 404 });
  await assert.rejects(() => svc.createPoll(ME, { conversationId: CONV, question: "Q", options: ["a"] }), { status: 400 });
  blocked = true;
  await assert.rejects(() => svc.createPoll(ME, { conversationId: CONV, question: "Q", options: ["a", "b"] }), { status: 403 });
});

test("voting replaces the caller's previous choice and is visible to everyone", async () => {
  let r = await svc.vote(ME, POLL, [OPT_A]);
  assert.deepEqual(r.poll.options.map((o) => o.userIds), [[ME], []]);
  await svc.vote(OTHER, POLL, [OPT_A]);
  r = await svc.vote(ME, POLL, [OPT_B]); // change of mind
  assert.deepEqual(r.poll.options.map((o) => o.userIds), [[OTHER], [ME]]);
  r = await svc.vote(ME, POLL, []); // withdraw
  assert.deepEqual(r.poll.options.map((o) => o.userIds), [[OTHER], []]);
  assert.equal(r.conversationId, CONV);
});

test("voting rules: members only, real options, one choice unless multiple, not when closed or deleted", async () => {
  await assert.rejects(() => svc.vote(STRANGER, POLL, [OPT_A]), { status: 404 });
  await assert.rejects(() => svc.vote(ME, "bad", [OPT_A]), { status: 404 });
  await assert.rejects(() => svc.vote(ME, POLL, [id(9)]), { status: 400 });
  await assert.rejects(() => svc.vote(ME, POLL, [OPT_A, OPT_B]), { status: 400 });
  db.multiple = true;
  await svc.vote(ME, POLL, [OPT_A, OPT_B]);
  db.closedAt = new Date();
  await assert.rejects(() => svc.vote(ME, POLL, [OPT_A]), { status: 409 });
  db.closedAt = null;
  db.deleted = true;
  await assert.rejects(() => svc.vote(ME, POLL, [OPT_A]), { status: 404 });
});

test("only the poll's creator can close it", async () => {
  await assert.rejects(() => svc.closePoll(ME, POLL), { status: 403 }); // creator in the fixture is OTHER
  const r = await svc.closePoll(OTHER, POLL);
  assert.equal(r.poll.closed, true);
  await svc.closePoll(OTHER, POLL); // idempotent
  await assert.rejects(() => svc.closePoll(STRANGER, POLL), { status: 404 });
});
