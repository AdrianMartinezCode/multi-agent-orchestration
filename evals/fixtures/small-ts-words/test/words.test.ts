import assert from "node:assert/strict";
import { test } from "node:test";
import { firstWords, wordCount } from "../src/words.ts";

test("wordCount counts words separated by any whitespace", () => {
  assert.equal(wordCount("one two  three\nfour"), 4);
  assert.equal(wordCount("   "), 0);
});

test("firstWords keeps the first n words", () => {
  assert.equal(firstWords("a b c d", 2), "a b");
  assert.equal(firstWords("a b", 5), "a b");
});
