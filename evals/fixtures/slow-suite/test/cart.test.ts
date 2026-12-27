import assert from "node:assert/strict";
import { test } from "node:test";
import { total } from "../src/price.ts";

test("total counts each item as many times as its quantity", () => {
  assert.equal(total([{ price: 2, qty: 3 }]), 6);
});
