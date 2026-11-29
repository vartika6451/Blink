import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateClientId,
  validateEmoji,
  clampLimit,
  encodeCursor,
  decodeCursor,
  groupReactions,
  serializeMessage,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
} from "../utils/messageFormat.js";
import { ValidationError } from "../utils/validate.js";

test("validateClientId accepts URL-safe keys and treats empty as absent", () => {
  assert.equal(validateClientId("abcd1234-_XY"), "abcd1234-_XY");
  assert.equal(validateClientId(undefined), null);
  assert.equal(validateClientId(""), null);
  assert.throws(() => validateClientId("short"), ValidationError);
  assert.throws(() => validateClientId("has spaces in it!"), ValidationError);
  assert.throws(() => validateClientId("x".repeat(65)), ValidationError);
  assert.throws(() => validateClientId(12345678), ValidationError);
});

test("validateEmoji accepts emoji and rejects text or markup", () => {
  for (const e of ["👍", "❤️", "👨‍👩‍👧", "🇮🇳", "1️⃣", "👍🏽"]) assert.equal(validateEmoji(e), e);
  for (const bad of ["", "a", "ab", "<b>", "👍a", "👍".repeat(9), 5, null]) {
    assert.throws(() => validateEmoji(bad), ValidationError, String(bad));
  }
});

test("clampLimit defaults and caps", () => {
  assert.equal(clampLimit(undefined), DEFAULT_PAGE_SIZE);
  assert.equal(clampLimit("abc"), DEFAULT_PAGE_SIZE);
  assert.equal(clampLimit("0"), DEFAULT_PAGE_SIZE);
  assert.equal(clampLimit("20"), 20);
  assert.equal(clampLimit("100000"), MAX_PAGE_SIZE);
});

test("cursor round-trips and rejects garbage", () => {
  const m = { id: "3f2b8c1e-9a4d-4e6b-8c2a-1d2e3f4a5b6c", createdAt: new Date("2026-01-02T03:04:05.678Z") };
  const c = encodeCursor(m);
  const d = decodeCursor(c);
  assert.equal(d.id, m.id);
  assert.equal(d.createdAt.toISOString(), "2026-01-02T03:04:05.678Z");
  assert.equal(decodeCursor(undefined), null);
  assert.throws(() => decodeCursor("%%%"), ValidationError);
  assert.throws(() => decodeCursor(Buffer.from("not-a-date|x").toString("base64url")), ValidationError);
  assert.throws(() => decodeCursor("a".repeat(500)), ValidationError);
});

test("groupReactions groups by emoji in first-seen order", () => {
  const rows = [
    { emoji: "👍", userId: "a" },
    { emoji: "❤️", userId: "b" },
    { emoji: "👍", userId: "c" },
  ];
  assert.deepEqual(groupReactions(rows), [
    { emoji: "👍", userIds: ["a", "c"] },
    { emoji: "❤️", userIds: ["b"] },
  ]);
  assert.deepEqual(groupReactions(undefined), []);
});

test("serializeMessage hides text of deleted messages and of deleted replies", () => {
  const base = {
    id: "m1", conversationId: "c1", senderId: "u1", text: "secret", createdAt: new Date(),
    sender: { id: "u1", name: "A", username: "a" },
  };
  const live = serializeMessage({ ...base, clientId: "client-abc-123", reactions: [{ emoji: "👍", userId: "u2" }] });
  assert.equal(live.text, "secret");
  assert.equal(live.deleted, false);
  assert.equal(live.clientId, "client-abc-123");
  assert.deepEqual(live.reactions, [{ emoji: "👍", userIds: ["u2"] }]);

  const gone = serializeMessage({ ...base, deletedAt: new Date() });
  assert.equal(gone.text, "");
  assert.equal(gone.deleted, true);

  const withReply = serializeMessage({
    ...base,
    replyTo: { id: "m0", senderId: "u2", text: "x".repeat(500), deletedAt: null, sender: { name: "B" } },
  });
  assert.equal(withReply.replyTo.text.length, 200);
  assert.equal(withReply.replyTo.senderName, "B");

  const replyToDeleted = serializeMessage({
    ...base,
    replyTo: { id: "m0", senderId: "u2", text: "private", deletedAt: new Date(), sender: { name: "B" } },
  });
  assert.equal(replyToDeleted.replyTo.text, "");
  assert.equal(replyToDeleted.replyTo.deleted, true);
});
