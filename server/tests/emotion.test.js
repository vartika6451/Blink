import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyLocally, classifyEmotion } from "../utils/emotionClassifier.js";

const MOODS = ["romantic", "funny", "angry", "sad", "excited", "calm", "motivational", "celebration", "horror", "fantasy", "friendly", "professional"];

test("classifyLocally returns a valid mood and a confidence in range", () => {
  const r = classifyLocally(["I love you so much ❤", "you are beautiful, let's go on a date"]);
  assert.ok(MOODS.includes(r.emotion));
  assert.ok(r.confidence >= 0.5 && r.confidence <= 0.95);
});

test("classifyLocally falls back to friendly at 0.5 for empty or unmatched input", () => {
  assert.deepEqual(classifyLocally([]), { emotion: "friendly", confidence: 0.5 });
  assert.deepEqual(classifyLocally(["zzzz qqqq"]), { emotion: "friendly", confidence: 0.5 });
});

test("classifyLocally weights recent messages more heavily", () => {
  const older = classifyLocally(["I hate this, so angry, furious", "ok", "ok", "ok", "ok", "ok", "haha lol so funny 😂😂"]);
  assert.equal(older.emotion, "funny");
});

test("each of the 12 moods is reachable by the local classifier", () => {
  const samples = {
    romantic: ["I love you darling ❤"],
    funny: ["lol haha that joke was hilarious 😂"],
    angry: ["I hate this, I am furious 😡"],
    sad: ["I feel so sad and lonely 😢"],
    excited: ["omg this is awesome and amazing 🎉"],
    calm: ["let's relax and breathe, peaceful and quiet"],
    motivational: ["keep going, never give up, achieve your goals 💪"],
    celebration: ["congratulations! happy birthday, let's celebrate 🎂"],
    horror: ["a creepy ghost in a haunted house 👻"],
    fantasy: ["a unicorn and a dragon cast a magic spell 🦄"],
    friendly: ["thanks friend, welcome, nice to see you 😊"],
    professional: ["meeting about the project deadline and the client report"],
  };
  for (const [mood, msgs] of Object.entries(samples)) {
    assert.equal(classifyLocally(msgs).emotion, mood, `expected ${mood}`);
  }
});

test("classifyEmotion uses the local classifier when cloud classification is not enabled", async () => {
  delete process.env.ALLOW_CLOUD_AI_CLASSIFICATION;
  process.env.GEMINI_API_KEY = "test-key-that-must-not-be-used";
  const originalFetch = globalThis.fetch;
  let fetched = false;
  globalThis.fetch = async () => { fetched = true; throw new Error("network must not be used"); };
  try {
    const r = await classifyEmotion([{ sender: "A", text: "lol haha funny 😂" }]);
    assert.equal(r.emotion, "funny");
    assert.equal(fetched, false);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.GEMINI_API_KEY;
  }
});
