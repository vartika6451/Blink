import { test } from "node:test";
import assert from "node:assert/strict";
import { presignS3Url, signFileToken, verifyFileToken } from "../utils/signing.js";

test("SigV4 presign reproduces the worked example from the AWS S3 documentation", () => {
  const url = presignS3Url({
    method: "GET",
    host: "examplebucket.s3.amazonaws.com",
    path: "/test.txt",
    region: "us-east-1",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    expiresSeconds: 86400,
    now: new Date(Date.UTC(2013, 4, 24, 0, 0, 0)),
  });
  assert.equal(
    url,
    "https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"
  );
});

test("presign encodes odd keys and extra query parameters, and changes with the method", () => {
  const base = { host: "b.example.com", region: "auto", accessKeyId: "k", secretAccessKey: "s", expiresSeconds: 60, now: new Date(0) };
  const get = presignS3Url({ ...base, method: "GET", path: "/a b/ü.png", query: { "response-content-disposition": 'attachment; filename="x.png"' } });
  assert.ok(get.includes("/a%20b/%C3%BC.png?"));
  assert.ok(get.includes("response-content-disposition=attachment%3B%20filename%3D%22x.png%22"));
  const put = presignS3Url({ ...base, method: "PUT", path: "/a b/ü.png" });
  assert.notEqual(get.split("X-Amz-Signature=")[1], put.split("X-Amz-Signature=")[1]);
});

test("local file tokens verify only for the right file, unexpired, untampered", () => {
  const exp = Date.now() + 60_000;
  const sig = signFileToken("secret", "att-1", exp);
  assert.equal(verifyFileToken("secret", "att-1", exp, sig), true);
  assert.equal(verifyFileToken("secret", "att-2", exp, sig), false);
  assert.equal(verifyFileToken("other", "att-1", exp, sig), false);
  assert.equal(verifyFileToken("secret", "att-1", exp + 1, sig), false);
  assert.equal(verifyFileToken("secret", "att-1", exp, sig.slice(0, -1) + (sig.endsWith("0") ? "1" : "0")), false);
  assert.equal(verifyFileToken("secret", "att-1", exp, "zz"), false);
  assert.equal(verifyFileToken("secret", "att-1", exp, undefined), false);
  const past = Date.now() - 1;
  assert.equal(verifyFileToken("secret", "att-1", past, signFileToken("secret", "att-1", past)), false);
  assert.equal(verifyFileToken("secret", "att-1", "NaN", sig), false);
});
