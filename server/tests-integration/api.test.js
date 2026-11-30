// End-to-end API test against a REAL server and a REAL PostgreSQL database.
// Needs DATABASE_URL (migrated) and runs in CI (see .github/workflows/ci.yml).
//   DATABASE_URL=... JWT_SECRET=... npm run test:integration
import { test, before } from "node:test";
import assert from "node:assert/strict";
import os from "os";
import crypto from "crypto";
import WebSocket from "ws";

const PORT = process.env.PORT || "5099";
process.env.PORT = PORT;
process.env.NODE_ENV ||= "test";
process.env.CORS_ORIGINS ||= "http://localhost:3000";
process.env.UPLOAD_DIR ||= os.tmpdir() + "/blink-it-uploads";
const BASE = `http://127.0.0.1:${PORT}`;
const WS = `ws://127.0.0.1:${PORT}`;

const suffix = crypto.randomBytes(4).toString("hex");
const PASSWORD = "Correct-horse-1";
const users = {};

const call = async (method, path, { token, body, headers = {}, raw } = {}) => {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(raw ? {} : body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  let json = null;
  try {
    json = await res.clone().json();
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, res };
};

const register = async (key) => {
  const r = await call("POST", "/api/auth/register", { body: { name: `User ${key}`, username: `it_${key}_${suffix}`, email: `it_${key}_${suffix}@example.com`, password: PASSWORD } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  users[key] = { ...r.json.user, token: r.json.token, cookie: r.res.headers.getSetCookie().find((c) => c.startsWith("blink_rt=")) };
  return users[key];
};

const openSocket = (token) =>
  new Promise((resolve, reject) => {
    const events = [];
    const ws = new WebSocket(`${WS}?token=${encodeURIComponent(token)}`);
    ws.on("message", (m) => events.push(JSON.parse(m.toString())));
    ws.on("open", () => resolve({ ws, events }));
    ws.on("error", reject);
    ws.on("unexpected-response", (_req, res) => reject(Object.assign(new Error("rejected"), { status: res.statusCode })));
  });

const waitFor = async (predicate, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = predicate();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out waiting for condition");
};

before(async () => {
  await import("../server.js"); // starts the real server on PORT
  const end = Date.now() + 15000;
  for (;;) {
    try {
      if ((await fetch(`${BASE}/healthz`)).ok) break;
    } catch {
      /* not listening yet */
    }
    if (Date.now() > end) throw new Error("server did not start");
    await new Promise((r) => setTimeout(r, 100));
  }
});

test("health endpoints", async () => {
  assert.equal((await call("GET", "/healthz")).status, 200);
  assert.equal((await call("GET", "/readyz")).status, 200); // proves the database is reachable
});

test("security headers are set and unknown routes are 404", async () => {
  const r = await call("GET", "/healthz");
  assert.equal(r.res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.res.headers.get("x-powered-by"), null);
  assert.equal((await call("GET", "/nope")).status, 404);
});

test("registration validates input, rejects duplicates, and returns a session", async () => {
  const a = await register("a");
  assert.ok(a.token && a.cookie);
  assert.ok(/HttpOnly/i.test(a.cookie));
  assert.equal((await call("POST", "/api/auth/register", { body: { name: "x", username: "ab", email: "bad", password: "short" } })).status, 400);
  const dup = await call("POST", "/api/auth/register", { body: { name: "A", username: `it_a_${suffix}`, email: `other_${suffix}@example.com`, password: PASSWORD } });
  assert.equal(dup.status, 409);
  await register("b");
  await register("c");
});

test("login: wrong password and unknown user look the same; bots cannot log in", async () => {
  const wrong = await call("POST", "/api/auth/login", { body: { email: `it_a_${suffix}@example.com`, password: "Wrong-password-1" } });
  const unknown = await call("POST", "/api/auth/login", { body: { email: `nobody_${suffix}@example.com`, password: "Wrong-password-1" } });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.equal(wrong.json.message, unknown.json.message);
  const ok = await call("POST", "/api/auth/login", { body: { email: `IT_A_${suffix}@EXAMPLE.com`, password: PASSWORD } });
  assert.equal(ok.status, 200); // email is case-insensitive
  const bot = await call("POST", "/api/auth/login", { body: { email: "jarvis@blink.ai", password: "password123" } });
  assert.equal(bot.status, 401);
});

test("protected routes reject missing, malformed and forged tokens", async () => {
  assert.equal((await call("GET", "/api/auth/me")).status, 401);
  assert.equal((await call("GET", "/api/auth/me", { token: "garbage" })).status, 401);
  const forged = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(`{"id":"${users.a.id}"}`).toString("base64url")}.`;
  assert.equal((await call("GET", "/api/auth/me", { token: forged })).status, 401);
  assert.equal((await call("GET", "/api/auth/me", { token: users.a.token })).status, 200);
});

test("friends: request, accept, and the relationship shows up in search", async () => {
  const search = await call("GET", `/api/users/search?q=it_b_${suffix}`, { token: users.a.token });
  assert.equal(search.json.users[0].id, users.b.id);
  assert.equal(search.json.users[0].relationship, "none");
  const req = await call("POST", "/api/friends/requests", { token: users.a.token, body: { userId: users.b.id } });
  assert.equal(req.status, 201);
  assert.equal((await call("POST", "/api/friends/requests", { token: users.a.token, body: { userId: users.b.id } })).status, 409);
  const incoming = await call("GET", "/api/friends/requests", { token: users.b.token });
  assert.equal(incoming.json.incoming.length, 1);
  assert.equal((await call("POST", `/api/friends/requests/${incoming.json.incoming[0].id}/accept`, { token: users.a.token })).status, 404); // sender cannot accept
  assert.equal((await call("POST", `/api/friends/requests/${incoming.json.incoming[0].id}/accept`, { token: users.b.token })).status, 200);
  const friends = await call("GET", "/api/friends", { token: users.a.token });
  assert.equal(friends.json.friends[0].id, users.b.id);
});

let conversationId;
let firstMessage;

test("messaging: send, idempotent retry, history, and the other participant can read it", async () => {
  const clientId = `client-${suffix}-0001`;
  const sent = await call("POST", "/api/chat/message", { token: users.a.token, body: { recipientId: users.b.id, text: "hello b", clientId } });
  assert.equal(sent.status, 201);
  conversationId = sent.json.newMessage.conversationId;
  firstMessage = sent.json.newMessage;

  const retry = await call("POST", "/api/chat/message", { token: users.a.token, body: { recipientId: users.b.id, text: "hello b", clientId } });
  assert.equal(retry.status, 200);
  assert.equal(retry.json.duplicate, true);
  assert.equal(retry.json.newMessage.id, firstMessage.id);

  const history = await call("GET", `/api/chat/messages/${conversationId}`, { token: users.b.token });
  assert.equal(history.status, 200);
  assert.equal(history.json.messages.length, 1);

  const list = await call("GET", "/api/chat/conversations", { token: users.b.token });
  assert.equal(list.json.conversations[0].unread, 1);
  assert.equal((await call("POST", `/api/chat/conversation/${conversationId}/read`, { token: users.b.token })).status, 200);
  assert.equal((await call("GET", "/api/chat/conversations", { token: users.b.token })).json.conversations[0].unread, 0);
});

test("authorization: a third user cannot read, write, edit, react to, or search into the conversation", async () => {
  const c = users.c.token;
  assert.equal((await call("GET", `/api/chat/messages/${conversationId}`, { token: c })).status, 404);
  assert.equal((await call("POST", "/api/chat/message", { token: c, body: { conversationId, text: "intruder" } })).status, 404);
  assert.equal((await call("PATCH", `/api/chat/message/${firstMessage.id}`, { token: c, body: { text: "hax" } })).status, 404);
  assert.equal((await call("POST", `/api/chat/message/${firstMessage.id}/reactions`, { token: c, body: { emoji: "👍" } })).status, 404);
  assert.equal((await call("GET", `/api/chat/conversation/${conversationId}/emotion`, { token: c })).status, 404);
  assert.equal((await call("POST", `/api/chat/message/${firstMessage.id}/pin`, { token: c, body: { pinned: true } })).status, 404);
  const search = await call("GET", "/api/chat/search?q=hello", { token: c });
  assert.equal(search.json.results.length, 0);
  // the member (B) did find it
  assert.equal((await call("GET", "/api/chat/search?q=hello", { token: users.b.token })).json.results.length, 1);
});

test("edit and delete are limited to the author; deleted text disappears", async () => {
  assert.equal((await call("PATCH", `/api/chat/message/${firstMessage.id}`, { token: users.b.token, body: { text: "not yours" } })).status, 404);
  const edit = await call("PATCH", `/api/chat/message/${firstMessage.id}`, { token: users.a.token, body: { text: "hello b (edited)" } });
  assert.equal(edit.json.message.text, "hello b (edited)");
  const react = await call("POST", `/api/chat/message/${firstMessage.id}/reactions`, { token: users.b.token, body: { emoji: "👍" } });
  assert.deepEqual(react.json.reactions, [{ emoji: "👍", userIds: [users.b.id] }]);
  assert.equal((await call("POST", `/api/chat/message/${firstMessage.id}/reactions`, { token: users.b.token, body: { emoji: "not an emoji" } })).status, 400);
  assert.equal((await call("DELETE", `/api/chat/message/${firstMessage.id}`, { token: users.a.token })).status, 200);
  const history = await call("GET", `/api/chat/messages/${conversationId}`, { token: users.b.token });
  assert.equal(history.json.messages[0].deleted, true);
  assert.equal(history.json.messages[0].text, "");
});

test("websocket: bad tokens are refused, members receive messages live, non-members cannot post", async () => {
  await assert.rejects(() => openSocket("garbage"), (e) => e.status === 401 || /401|rejected|ECONNRESET|socket hang up/i.test(String(e.message)));

  const b = await openSocket(users.b.token);
  const c = await openSocket(users.c.token);
  await call("POST", "/api/chat/message", { token: users.a.token, body: { conversationId, text: "live message" } });
  const got = await waitFor(() => b.events.find((e) => e.type === "NEW_MESSAGE" && e.payload.text === "live message"));
  assert.equal(got.payload.conversationId, conversationId);
  assert.equal(c.events.some((e) => e.type === "NEW_MESSAGE"), false); // C never receives it

  c.ws.send(JSON.stringify({ type: "SEND_MESSAGE", payload: { conversationId, text: "spoof", clientId: `client-${suffix}-spoof1` } }));
  const err = await waitFor(() => c.events.find((e) => e.type === "ERROR"));
  assert.equal(err.code, "FORBIDDEN");
  const history = await call("GET", `/api/chat/messages/${conversationId}`, { token: users.a.token });
  assert.ok(!history.json.messages.some((m) => m.text === "spoof"));

  // B sends over the socket and is acknowledged, then A is told.
  b.ws.send(JSON.stringify({ type: "SEND_MESSAGE", payload: { conversationId, text: "from b", clientId: `client-${suffix}-ws001` } }));
  const ack = await waitFor(() => b.events.find((e) => e.type === "ACK"));
  assert.equal(ack.payload.message.text, "from b");
  b.ws.close();
  c.ws.close();
});

test("sessions: refresh rotates the token, the old one is not reusable, logout revokes access", async () => {
  const login = await call("POST", "/api/auth/login", { body: { email: `it_b_${suffix}@example.com`, password: PASSWORD } });
  const cookie1 = login.res.headers.getSetCookie().find((c) => c.startsWith("blink_rt=")).split(";")[0];
  const csrf = { "X-Requested-With": "blink", Cookie: cookie1 };

  assert.equal((await call("POST", "/api/auth/refresh", { headers: { Cookie: cookie1 } })).status, 403); // missing CSRF header
  assert.equal((await call("POST", "/api/auth/refresh", { headers: { ...csrf, Origin: "https://evil.example" } })).status, 403);

  const refreshed = await call("POST", "/api/auth/refresh", { headers: csrf });
  assert.equal(refreshed.status, 200);
  const cookie2 = refreshed.res.headers.getSetCookie().find((c) => c.startsWith("blink_rt=")).split(";")[0];
  assert.notEqual(cookie1, cookie2);

  // The first cookie again, immediately: treated as a cross-tab race, not as success.
  assert.equal((await call("POST", "/api/auth/refresh", { headers: csrf })).status, 409);

  const me = await call("GET", "/api/auth/me", { token: refreshed.json.token });
  assert.equal(me.status, 200);
  const sessions = await call("GET", "/api/auth/sessions", { token: refreshed.json.token });
  assert.ok(sessions.json.sessions.some((s) => s.current));

  const out = await call("POST", "/api/auth/logout", { headers: { "X-Requested-With": "blink", Cookie: cookie2 } });
  assert.equal(out.status, 200);
  assert.equal((await call("GET", "/api/auth/me", { token: refreshed.json.token })).status, 401); // access token died with the session
  assert.equal((await call("POST", "/api/auth/refresh", { headers: { "X-Requested-With": "blink", Cookie: cookie2 } })).status, 401);
});

test("uploads: a real image is accepted, a disguised executable is refused, files are private", async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crypto.randomBytes(200)]);
  const up = await call("POST", "/api/attachments", { token: users.a.token, raw: png, headers: { "Content-Type": "application/octet-stream", "X-File-Name": "photo.png" } });
  assert.equal(up.status, 201, JSON.stringify(up.json));
  assert.equal(up.json.attachment.kind, "IMAGE");

  const exe = await call("POST", "/api/attachments", { token: users.a.token, raw: Buffer.concat([Buffer.from("MZ"), crypto.randomBytes(100)]), headers: { "Content-Type": "application/octet-stream", "X-File-Name": "cat.png" } });
  assert.equal(exe.status, 400);

  const id = up.json.attachment.id;
  assert.equal((await call("GET", `/api/attachments/${id}/url`, { token: users.b.token })).status, 404); // not sent yet: only the uploader
  const link = await call("GET", `/api/attachments/${id}/url`, { token: users.a.token });
  assert.equal(link.status, 200);
  const file = await fetch(link.json.url);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("content-type"), "image/png");
  assert.equal(file.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), png);
  const tampered = await fetch(link.json.url.replace(/sig=[0-9a-f]+/, `sig=${"0".repeat(64)}`));
  assert.equal(tampered.status, 404);

  // Send it to B; now B (a member) can open it, C cannot.
  const sent = await call("POST", "/api/chat/message", { token: users.a.token, body: { conversationId, text: "", attachmentIds: [id] } });
  assert.equal(sent.status, 201);
  assert.equal(sent.json.newMessage.attachments[0].id, id);
  assert.equal((await call("GET", `/api/attachments/${id}/url`, { token: users.b.token })).status, 200);
  assert.equal((await call("GET", `/api/attachments/${id}/url`, { token: users.c.token })).status, 404);
});

test("groups: roles are enforced", async () => {
  // A, B and C need to be friends of A to be added.
  const reqC = await call("POST", "/api/friends/requests", { token: users.a.token, body: { userId: users.c.id } });
  const incoming = (await call("GET", "/api/friends/requests", { token: users.c.token })).json.incoming[0];
  await call("POST", `/api/friends/requests/${incoming.id}/accept`, { token: users.c.token });
  assert.equal(reqC.status, 201);

  const g = await call("POST", "/api/groups", { token: users.a.token, body: { title: "IT group", memberIds: [users.b.id, users.c.id] } });
  assert.equal(g.status, 201, JSON.stringify(g.json));
  const gid = g.json.conversationId;
  assert.equal((await call("PATCH", `/api/groups/${gid}`, { token: users.b.token, body: { title: "hax" } })).status, 403);
  assert.equal((await call("DELETE", `/api/groups/${gid}/members/${users.c.id}`, { token: users.b.token })).status, 403);
  assert.equal((await call("PUT", `/api/groups/${gid}/members/${users.b.id}/role`, { token: users.a.token, body: { role: "ADMIN" } })).status, 200);
  assert.equal((await call("DELETE", `/api/groups/${gid}/members/${users.c.id}`, { token: users.b.token })).status, 200);
  // C is out: no more access
  assert.equal((await call("GET", `/api/chat/messages/${gid}`, { token: users.c.token })).status, 404);
});

test("login attempts are rate limited", async () => {
  let last;
  for (let i = 0; i < 12; i += 1) {
    last = await call("POST", "/api/auth/login", { body: { email: `it_a_${suffix}@example.com`, password: "Wrong-password-9" } });
  }
  assert.equal(last.status, 429);
  assert.ok(last.res.headers.get("retry-after"));
});
