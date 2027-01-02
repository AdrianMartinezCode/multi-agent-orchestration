import assert from "node:assert/strict";
import { test } from "node:test";
import { mean, sum } from "../src/stats.ts";

test("sum adds the numbers", () => {
  assert.equal(sum([1, 2, 3]), 6);
  assert.equal(sum([]), 0);
});

test("mean is the arithmetic mean", () => {
  assert.equal(mean([1, 2, 6]), 3);
  assert.equal(mean([]), 0);
});
