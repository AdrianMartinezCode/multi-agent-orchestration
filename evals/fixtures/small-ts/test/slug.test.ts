import assert from "node:assert/strict";
import { test } from "node:test";
import { slugify } from "../src/slug.ts";

test("slugify lowercases and joins words with a dash", () => {
  assert.equal(slugify("Hello World"), "hello-world");
});

test("slugify drops punctuation and extra spaces", () => {
  assert.equal(slugify("  Hello,   World!  "), "hello-world");
});

test("slugify leaves a slug as it is, and an empty title empty", () => {
  assert.equal(slugify("already-a-slug"), "already-a-slug");
  assert.equal(slugify(""), "");
});
