import { test, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resolvePrivacy, validatePrivacyUpdate, canSeeReadTime, presenceFor, DEFAULT_PRIVACY } from "../utils/privacy.js";
import { ValidationError } from "../utils/validate.js";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";

test("defaults keep existing behaviour; stored values override them", () => {
  assert.deepEqual(resolvePrivacy(null), DEFAULT_PRIVACY);
  assert.deepEqual(resolvePrivacy({ readReceipts: false }), { readReceipts: false, showOnline: true, searchable: true });
});

test("updates accept known boolean keys only", () => {
  assert.deepEqual(validatePrivacyUpdate({ showOnline: false }), { showOnline: false });
  for (const bad of [null, [], "x", {}, { nope: true }, { showOnline: "no" }, { searchable: 1 }]) {
    assert.throws(() => validatePrivacyUpdate(bad), ValidationError, JSON.stringify(bad));
  }
});

test("read times are visible only when both people share receipts", () => {
  const on = { readReceipts: true };
  const off = { readReceipts: false };
  assert.equal(canSeeReadTime(on, on), true);
  assert.equal(canSeeReadTime(on, off), false);
  assert.equal(canSeeReadTime(off, on), false);
  assert.equal(canSeeReadTime(off, off), false);
});

test("presence is hidden when the owner turned it off", () => {
  assert.equal(presenceFor(true, { showOnline: true }), "online");
  assert.equal(presenceFor(true, { showOnline: false }), "offline");
  assert.equal(presenceFor(false, { showOnline: true }), "offline");
});

let rows;
const fake = {
  userSettings: {
    findUnique: async ({ where }) => rows.find((r) => r.userId === where.userId) || null,
    findMany: async ({ where }) => rows.filter((r) => where.userId.in.includes(r.userId)),
    upsert: async ({ where, create, update }) => {
      const ex = rows.find((r) => r.userId === where.userId);
      if (ex) Object.assign(ex, update); else rows.push({ ...create });
    },
  },
};
let svc;
before(async () => {
  mock.module("../config/prisma.js", { namedExports: { prisma: fake } });
  svc = await import("../services/privacyService.js");
});
beforeEach(() => { rows = []; });

test("service: reads defaults, saves partial updates, keeps other values, and batches lookups", async () => {
  assert.deepEqual(await svc.getPrivacy(U1), DEFAULT_PRIVACY);
  await svc.updatePrivacy(U1, { readReceipts: false });
  const after = await svc.updatePrivacy(U1, { searchable: false });
  assert.deepEqual(after, { readReceipts: false, showOnline: true, searchable: false });
  const map = await svc.getPrivacyMap([U1, U2, U1]);
  assert.equal(map.size, 2);
  assert.equal(map.get(U1).readReceipts, false);
  assert.deepEqual(map.get(U2), DEFAULT_PRIVACY); // no row yet: defaults
  assert.equal((await svc.getPrivacyMap([])).size, 0);
  await assert.rejects(() => svc.updatePrivacy(U1, { bogus: true }), { status: 400 });
});
