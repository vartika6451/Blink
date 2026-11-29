import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSearchQuery } from "../utils/searchQuery.js";
import { ValidationError } from "../utils/validate.js";

// Wednesday 2026-03-18 15:30 UTC
const NOW = new Date(Date.UTC(2026, 2, 18, 15, 30));
const iso = (d) => d && d.toISOString();

test("plain words become keywords, filler words are dropped", () => {
  const r = parseSearchQuery("Find the message where someone shared a meeting date", NOW);
  assert.deepEqual(r.keywords, ["meeting", "date"]);
  assert.equal(r.dateFrom, null);
  assert.equal(r.fromName, null);
});

test("last week is the previous Monday-to-Monday range", () => {
  const r = parseSearchQuery("messages from last week", NOW);
  assert.equal(iso(r.dateFrom), "2026-03-09T00:00:00.000Z");
  assert.equal(iso(r.dateTo), "2026-03-16T00:00:00.000Z");
  assert.deepEqual(r.keywords, []);
  assert.deepEqual(r.description, ["last week"]);
});

test("today, yesterday, this week, last month, this month", () => {
  assert.deepEqual([iso(parseSearchQuery("budget today", NOW).dateFrom), iso(parseSearchQuery("budget today", NOW).dateTo)], ["2026-03-18T00:00:00.000Z", "2026-03-19T00:00:00.000Z"]);
  assert.equal(iso(parseSearchQuery("budget yesterday", NOW).dateFrom), "2026-03-17T00:00:00.000Z");
  const week = parseSearchQuery("budget this week", NOW);
  assert.equal(iso(week.dateFrom), "2026-03-16T00:00:00.000Z");
  assert.equal(iso(week.dateTo), "2026-03-23T00:00:00.000Z");
  const last = parseSearchQuery("budget last month", NOW);
  assert.equal(iso(last.dateFrom), "2026-02-01T00:00:00.000Z");
  assert.equal(iso(last.dateTo), "2026-03-01T00:00:00.000Z");
  const cur = parseSearchQuery("budget this month", NOW);
  assert.equal(iso(cur.dateFrom), "2026-03-01T00:00:00.000Z");
  assert.equal(iso(cur.dateTo), "2026-04-01T00:00:00.000Z");
});

test("last N days includes today", () => {
  const r = parseSearchQuery("invoice in the last 3 days", NOW);
  assert.equal(iso(r.dateFrom), "2026-03-16T00:00:00.000Z");
  assert.equal(iso(r.dateTo), "2026-03-19T00:00:00.000Z");
  assert.deepEqual(r.keywords, ["invoice"]);
});

test("named months resolve to the most recent such month", () => {
  const r = parseSearchQuery("trip in december", NOW);
  assert.equal(iso(r.dateFrom), "2025-12-01T00:00:00.000Z");
  assert.equal(iso(r.dateTo), "2026-01-01T00:00:00.000Z");
  const explicit = parseSearchQuery("trip in February 2024", NOW);
  assert.equal(iso(explicit.dateFrom), "2024-02-01T00:00:00.000Z");
  assert.equal(iso(parseSearchQuery("trip in march", NOW).dateFrom), "2026-03-01T00:00:00.000Z");
});

test("sender filters: from a name, and from me", () => {
  const sam = parseSearchQuery("invoice from Sam", NOW);
  assert.equal(sam.fromName, "sam");
  assert.deepEqual(sam.keywords, ["invoice"]);
  const me = parseSearchQuery("messages from me about dinner", NOW);
  assert.equal(me.fromMe, true);
  assert.equal(me.fromName, null);
  assert.deepEqual(me.keywords, ["dinner"]);
});

test("time zones shift day boundaries", () => {
  // User at UTC+5:30 (getTimezoneOffset = -330). 2026-03-18 15:30 UTC is 21:00 local on the 18th.
  const r = parseSearchQuery("budget today", NOW, -330);
  assert.equal(iso(r.dateFrom), "2026-03-17T18:30:00.000Z");
  // User at UTC-8 (offset 480): 07:30 local on the 18th, still the 18th.
  assert.equal(iso(parseSearchQuery("budget today", NOW, 480).dateFrom), "2026-03-18T08:00:00.000Z");
  // Late UTC evening that is already tomorrow for UTC+10
  const late = new Date(Date.UTC(2026, 2, 18, 20, 0));
  assert.equal(iso(parseSearchQuery("budget today", late, -600).dateFrom), "2026-03-18T14:00:00.000Z");
});

test("links and punctuation survive in keywords; duplicates are removed; capped", () => {
  const r = parseSearchQuery("https://example.com/doc Doc doc", NOW);
  assert.ok(r.keywords.includes("https://example.com/doc"));
  assert.equal(r.keywords.filter((k) => k === "doc").length, 1);
  assert.equal(parseSearchQuery("a1 b2 c3 d4 e5 f6 g7 h8", NOW).keywords.length, 6);
});

test("empty, too short, too long, or content-free queries are rejected", () => {
  for (const bad of [undefined, 5, "", " a ", "x".repeat(201), "find messages", "from"]) {
    assert.throws(() => parseSearchQuery(bad, NOW), ValidationError, String(bad)?.slice(0, 20));
  }
  assert.doesNotThrow(() => parseSearchQuery("last week", NOW));
});

test("hostile timezone input is clamped, not trusted", () => {
  assert.doesNotThrow(() => parseSearchQuery("budget today", NOW, 99999999));
  assert.doesNotThrow(() => parseSearchQuery("budget today", NOW, "abc"));
});
