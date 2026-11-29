import { test } from "node:test";
import assert from "node:assert/strict";
import { rateLimit } from "../middleware/rateLimit.js";
import { securityHeaders } from "../middleware/securityHeaders.js";
import { isBotUser } from "../utils/bots.js";

const fakeRes = () => {
  const res = { headers: {}, statusCode: 200, body: undefined };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  res.removeHeader = (k) => { delete res.headers[k]; };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
};

test("rateLimit allows up to max then returns 429 with Retry-After", () => {
  const limiter = rateLimit({ windowMs: 60_000, max: 2 });
  const req = { ip: "1.2.3.4" };
  let passed = 0;
  const next = () => { passed += 1; };

  limiter(req, fakeRes(), next);
  limiter(req, fakeRes(), next);
  const blocked = fakeRes();
  limiter(req, blocked, next);

  assert.equal(passed, 2);
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.body.success, false);
  assert.ok(blocked.headers["Retry-After"]);
});

test("rateLimit tracks keys independently", () => {
  const limiter = rateLimit({ windowMs: 60_000, max: 1, keyFn: (r) => r.key });
  let passed = 0;
  const next = () => { passed += 1; };
  limiter({ key: "a" }, fakeRes(), next);
  limiter({ key: "b" }, fakeRes(), next);
  assert.equal(passed, 2);
});

test("securityHeaders sets the expected headers and calls next", () => {
  const res = fakeRes();
  let called = false;
  securityHeaders({}, res, () => { called = true; });
  assert.equal(called, true);
  assert.equal(res.headers["X-Content-Type-Options"], "nosniff");
  assert.equal(res.headers["X-Frame-Options"], "DENY");
  assert.match(res.headers["Content-Security-Policy"], /default-src 'none'/);
});

test("isBotUser flags seeded assistant accounts", () => {
  assert.equal(isBotUser({ username: "jarvis", email: "x@y.com" }), true);
  assert.equal(isBotUser({ username: "someone", email: "echo@blink.ai" }), true);
  assert.equal(isBotUser({ username: "alice", email: "alice@example.com" }), false);
  assert.equal(isBotUser(null), false);
});
