import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ValidationError,
  isUuid,
  validateEmail,
  validateUsername,
  validatePassword,
  validateMessageText,
  validateDate,
  validateProfileImage,
  MAX_MESSAGE_LENGTH,
} from "../utils/validate.js";

test("isUuid accepts UUIDs and rejects other strings", () => {
  assert.equal(isUuid("3f2b8c1e-9a4d-4e6b-8c2a-1d2e3f4a5b6c"), true);
  assert.equal(isUuid("not-a-uuid"), false);
  assert.equal(isUuid("' OR 1=1 --"), false);
  assert.equal(isUuid(undefined), false);
  assert.equal(isUuid({ id: "x" }), false);
});

test("validateEmail normalizes case and rejects invalid input", () => {
  assert.equal(validateEmail("  Foo@Example.COM "), "foo@example.com");
  assert.throws(() => validateEmail("nope"), ValidationError);
  assert.throws(() => validateEmail(["a@b.co"]), ValidationError);
});

test("validateUsername restricts characters and length", () => {
  assert.equal(validateUsername("Blink_User1"), "blink_user1");
  assert.throws(() => validateUsername("ab"), ValidationError);
  assert.throws(() => validateUsername("bad name"), ValidationError);
  assert.throws(() => validateUsername("<script>"), ValidationError);
});

test("validatePassword enforces length and mixed characters", () => {
  assert.equal(validatePassword("abcdefg1"), "abcdefg1");
  assert.throws(() => validatePassword("short1"), ValidationError);
  assert.throws(() => validatePassword("onlyletters"), ValidationError);
  assert.throws(() => validatePassword("12345678"), ValidationError);
  assert.throws(() => validatePassword("a1".repeat(80)), ValidationError);
});

test("validateMessageText trims and caps length", () => {
  assert.equal(validateMessageText("  hi  "), "hi");
  assert.throws(() => validateMessageText("   "), ValidationError);
  assert.throws(() => validateMessageText("x".repeat(MAX_MESSAGE_LENGTH + 1)), ValidationError);
  assert.throws(() => validateMessageText(42), ValidationError);
});

test("validateDate rejects non-strings and invalid dates", () => {
  assert.ok(validateDate("2030-01-01T10:00:00Z") instanceof Date);
  assert.throws(() => validateDate("garbage"), ValidationError);
  assert.throws(() => validateDate(1700000000000), ValidationError);
});

test("validateProfileImage allows https and raster data URLs only", () => {
  assert.equal(validateProfileImage(""), "");
  assert.equal(validateProfileImage("https://example.com/a.png"), "https://example.com/a.png");
  assert.ok(validateProfileImage("data:image/png;base64,iVBORw0KGgo="));
  assert.throws(() => validateProfileImage("http://example.com/a.png"), ValidationError);
  assert.throws(() => validateProfileImage("javascript:alert(1)"), ValidationError);
  assert.throws(() => validateProfileImage("data:image/svg+xml;base64,PHN2Zz4="), ValidationError);
  assert.throws(() => validateProfileImage("data:text/html;base64,PGgxPg=="), ValidationError);
});
