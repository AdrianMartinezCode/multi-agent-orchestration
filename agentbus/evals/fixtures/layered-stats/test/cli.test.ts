import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { test } from "node:test";
import { run } from "../src/cli.ts";

appendFileSync(new URL("../cli-test.log", import.meta.url), "run\n");

test("run prints the sum", () => {
  assert.equal(run(["1", "2", "6"]), "9");
});
