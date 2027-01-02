import assert from "node:assert/strict";
import { test } from "node:test";
import { run } from "../src/cli.ts";

test("converts both ways", () => {
  assert.deepEqual(run(["to-roman", "14"]), { code: 0, out: "XIV" });
  assert.deepEqual(run(["from-roman", "XIV"]), { code: 0, out: "14" });
});

test("anything but plain digits is a usage error", () => {
  for (const arg of ["", " ", "0x10", "1e3", "14.0", "+14", "014", "-1"]) {
    assert.equal(run(["to-roman", arg]).code, 2);
  }
});

test("a missing or extra argument or an unknown command is a usage error", () => {
  assert.equal(run([]).code, 2);
  assert.equal(run(["to-roman"]).code, 2);
  assert.equal(run(["to-roman", "1", "2"]).code, 2);
  assert.equal(run(["nope", "1"]).code, 2);
});
