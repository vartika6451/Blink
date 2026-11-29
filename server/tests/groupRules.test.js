import { test } from "node:test";
import assert from "node:assert/strict";
import { canRemove, canChangeRoles, canEditGroup, pickSuccessor, validateGroupTitle, validateGroupDescription, validateRole, uniqueIds } from "../utils/groupRules.js";
import { ValidationError } from "../utils/validate.js";

test("removal rules: owner removes anyone but themselves-as-owner; admin removes members only; member removes nobody", () => {
  assert.equal(canRemove("OWNER", "ADMIN"), true);
  assert.equal(canRemove("OWNER", "MEMBER"), true);
  assert.equal(canRemove("OWNER", "OWNER"), false);
  assert.equal(canRemove("ADMIN", "MEMBER"), true);
  assert.equal(canRemove("ADMIN", "ADMIN"), false);
  assert.equal(canRemove("ADMIN", "OWNER"), false);
  assert.equal(canRemove("MEMBER", "MEMBER"), false);
});

test("only the owner changes roles; owner and admins edit the group", () => {
  assert.equal(canChangeRoles("OWNER"), true);
  assert.equal(canChangeRoles("ADMIN"), false);
  assert.equal(canEditGroup("ADMIN"), true);
  assert.equal(canEditGroup("MEMBER"), false);
});

test("successor is the earliest admin, else the earliest member", () => {
  const members = [
    { userId: "o", role: "OWNER", joinedAt: new Date(1) },
    { userId: "m1", role: "MEMBER", joinedAt: new Date(2) },
    { userId: "a1", role: "ADMIN", joinedAt: new Date(5) },
    { userId: "a2", role: "ADMIN", joinedAt: new Date(4) },
  ];
  assert.equal(pickSuccessor(members, "o").userId, "a2");
  assert.equal(pickSuccessor(members.filter((m) => m.role !== "ADMIN"), "o").userId, "m1");
  assert.equal(pickSuccessor([members[0]], "o"), null);
});

test("validators", () => {
  assert.equal(validateGroupTitle("  Team   Blink "), "Team Blink");
  assert.throws(() => validateGroupTitle(""), ValidationError);
  assert.throws(() => validateGroupTitle("x".repeat(61)), ValidationError);
  assert.throws(() => validateGroupTitle(5), ValidationError);
  assert.equal(validateGroupDescription(undefined), null);
  assert.equal(validateGroupDescription("  hi "), "hi");
  assert.throws(() => validateGroupDescription("x".repeat(301)), ValidationError);
  assert.equal(validateRole("ADMIN"), "ADMIN");
  assert.throws(() => validateRole("OWNER"), ValidationError);
  assert.deepEqual(uniqueIds(["a", "a", "b"]), ["a", "b"]);
  assert.throws(() => uniqueIds([]), ValidationError);
  assert.throws(() => uniqueIds("a"), ValidationError);
  assert.throws(() => uniqueIds(Array.from({ length: 51 }, (_, i) => String(i))), ValidationError);
});
