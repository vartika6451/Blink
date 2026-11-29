import { test } from "node:test";
import assert from "node:assert/strict";
import { generateRefreshToken, hashToken, parseCookies, buildCookie, describeDevice, REFRESH_COOKIE } from "../utils/sessionTokens.js";

test("refresh tokens are long, unique and URL-safe; hashes are stable and not reversible to the token", () => {
  const a = generateRefreshToken();
  const b = generateRefreshToken();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(hashToken(a), hashToken(a));
  assert.notEqual(hashToken(a), hashToken(b));
  assert.match(hashToken(a), /^[0-9a-f]{64}$/);
  assert.ok(!hashToken(a).includes(a));
});

test("parseCookies handles several cookies, encoding, duplicates and junk", () => {
  assert.deepEqual(parseCookies("a=1; blink_rt=abc%20def; b=2"), { a: "1", blink_rt: "abc def", b: "2" });
  assert.deepEqual(parseCookies("a=1; a=2"), { a: "1" }); // first one wins
  assert.deepEqual(parseCookies(undefined), {});
  assert.deepEqual(parseCookies("novalue; =x; ok=1"), { ok: "1" });
  assert.deepEqual(parseCookies("bad=%E0%A4%A"), {});
});

test("buildCookie sets HttpOnly, path and SameSite; Secure and Domain only when asked; Max-Age 0 clears", () => {
  const c = buildCookie(REFRESH_COOKIE, "tok", { maxAgeSeconds: 100, secure: true, sameSite: "none", path: "/api/auth", domain: "example.com" });
  assert.equal(c, "blink_rt=tok; Path=/api/auth; HttpOnly; SameSite=None; Max-Age=100; Secure; Domain=example.com");
  const dev = buildCookie(REFRESH_COOKIE, "tok", { maxAgeSeconds: 100, secure: false, sameSite: "lax", path: "/api/auth" });
  assert.ok(dev.includes("SameSite=Lax") && !dev.includes("Secure") && !dev.includes("Domain"));
  const cleared = buildCookie(REFRESH_COOKIE, "", { maxAgeSeconds: 0, secure: false, sameSite: "lax", path: "/api/auth" });
  assert.ok(cleared.includes("Max-Age=0") && cleared.includes("Expires=Thu, 01 Jan 1970"));
  assert.ok(buildCookie("x", "a b;c", { secure: false, sameSite: "lax", path: "/" }).startsWith("x=a%20b%3Bc"));
});

test("describeDevice gives a short readable label", () => {
  assert.equal(describeDevice("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36 Edg/120"), "Edge on Windows");
  assert.equal(describeDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Firefox/121.0"), "Firefox on macOS");
  assert.equal(describeDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17) AppleWebKit Safari/604"), "Safari on iOS");
  assert.equal(describeDevice(""), "Unknown device");
});
