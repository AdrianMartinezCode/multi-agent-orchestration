import assert from "node:assert/strict";
import { test } from "node:test";
import * as stats from "../src/stats.ts";

test("sum and mean", () => {
  assert.equal(stats.sum([1, 2, 3]), 6);
  assert.equal(stats.mean([1, 2, 6]), 3);
});

test("median is the middle value of the sorted numbers", () => {
  const { median } = stats as unknown as {
    median: (nums: number[]) => number;
  };
  assert.equal(median([10, 2, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), 0);
});
