import assert from "node:assert/strict";
import { test } from "node:test";
import { run } from "../src/cli.ts";

test("mean prints the mean", () => {
  assert.deepEqual(run(["mean", "1", "2", "6"]), { code: 0, out: "3" });
});

test("mean with no numbers is a usage error", () => {
  assert.equal(run(["mean"]).code, 2);
});

test("an unknown command is a usage error", () => {
  assert.equal(run(["nope"]).code, 2);
});
