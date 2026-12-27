import assert from "node:assert/strict";
import { test } from "node:test";
import { total } from "../src/price.ts";

test("total of no items is 0", () => {
  assert.equal(total([]), 0);
});
