import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import { canTransition, validateCallType, validateSignal, turnCredentials, buildIceServers, durationSeconds, shapeCallForUser } from "../utils/callRules.js";
import { ValidationError } from "../utils/validate.js";

test("state transitions: only forward, finished calls stay finished", () => {
  assert.equal(canTransition("RINGING", "ACTIVE"), true);
  assert.equal(canTransition("RINGING", "REJECTED"), true);
  assert.equal(canTransition("RINGING", "ENDED"), false);
  assert.equal(canTransition("ACTIVE", "ENDED"), true);
  assert.equal(canTransition("ACTIVE", "RINGING"), false);
  for (const done of ["ENDED", "REJECTED", "MISSED", "CANCELLED", "FAILED"]) assert.equal(canTransition(done, "ACTIVE"), false);
});

test("validateCallType normalises and rejects", () => {
  assert.equal(validateCallType("audio"), "AUDIO");
  assert.equal(validateCallType("VIDEO"), "VIDEO");
  assert.throws(() => validateCallType("hologram"), ValidationError);
  assert.throws(() => validateCallType(undefined), ValidationError);
});

test("validateSignal passes only clean offer, answer and candidate shapes", () => {
  assert.deepEqual(validateSignal({ type: "offer", sdp: "v=0...", extra: "dropped" }), { type: "offer", sdp: "v=0..." });
  assert.deepEqual(validateSignal({ type: "answer", sdp: "v=0..." }), { type: "answer", sdp: "v=0..." });
  assert.deepEqual(
    validateSignal({ type: "candidate", candidate: { candidate: "candidate:1 1 udp ...", sdpMid: "0", sdpMLineIndex: 0, usernameFragment: "x" } }),
    { type: "candidate", candidate: { candidate: "candidate:1 1 udp ...", sdpMid: "0", sdpMLineIndex: 0 } }
  );
  assert.deepEqual(validateSignal({ type: "candidate", candidate: null }), { type: "candidate", candidate: null });
  for (const bad of [null, "x", {}, { type: "offer" }, { type: "offer", sdp: "" }, { type: "offer", sdp: "x".repeat(20001) },
    { type: "candidate", candidate: { candidate: "x".repeat(2001) } }, { type: "candidate", candidate: {} }, { type: "rollback" }]) {
    assert.throws(() => validateSignal(bad), ValidationError, JSON.stringify(bad)?.slice(0, 40));
  }
});

test("TURN credentials follow the coturn REST scheme and expire", () => {
  const now = Date.UTC(2026, 0, 1, 0, 0, 0);
  const c = turnCredentials({ secret: "s3cret", userId: "u1", ttlSeconds: 600, now });
  const expiry = now / 1000 + 600;
  assert.equal(c.username, `${expiry}:u1`);
  assert.equal(c.credential, crypto.createHmac("sha1", "s3cret").update(c.username).digest("base64"));
  assert.equal(c.expiresAt, expiry * 1000);
  const other = turnCredentials({ secret: "other", userId: "u1", ttlSeconds: 600, now });
  assert.notEqual(other.credential, c.credential);
});

test("buildIceServers always has STUN, adds TURN only when fully configured, never leaks the secret", () => {
  const none = buildIceServers({ userId: "u1" });
  assert.equal(none.turnConfigured, false);
  assert.equal(none.iceServers.length, 1);
  assert.match(none.iceServers[0].urls[0], /^stun:/);

  assert.equal(buildIceServers({ turnUrls: "turn:t.example.com", userId: "u1" }).turnConfigured, false);
  assert.equal(buildIceServers({ turnSecret: "x", userId: "u1" }).turnConfigured, false);

  const full = buildIceServers({ stunUrls: "stun:a.example.com", turnUrls: "turn:t.example.com:3478, turns:t.example.com:5349", turnSecret: "topsecret", userId: "u1", now: 0 });
  assert.equal(full.turnConfigured, true);
  assert.deepEqual(full.iceServers[0].urls, ["stun:a.example.com"]);
  assert.deepEqual(full.iceServers[1].urls, ["turn:t.example.com:3478", "turns:t.example.com:5349"]);
  assert.ok(full.iceServers[1].username && full.iceServers[1].credential);
  assert.ok(!JSON.stringify(full).includes("topsecret"));
});

test("durations and per-user history shape", () => {
  assert.equal(durationSeconds(new Date(1000), new Date(66000)), 65);
  assert.equal(durationSeconds(null, new Date()), 0);
  const call = { id: "c", conversationId: "v", callerId: "a", calleeId: "b", type: "VIDEO", status: "ENDED", createdAt: new Date(0),
    answeredAt: new Date(1000), endedAt: new Date(11000), caller: { id: "a" }, callee: { id: "b" } };
  assert.deepEqual(shapeCallForUser(call, "a"), { id: "c", conversationId: "v", type: "video", status: "ENDED", direction: "outgoing", peer: { id: "b" }, createdAt: new Date(0), durationSeconds: 10 });
  assert.equal(shapeCallForUser(call, "b").direction, "incoming");
  assert.deepEqual(shapeCallForUser(call, "b").peer, { id: "a" });
});
