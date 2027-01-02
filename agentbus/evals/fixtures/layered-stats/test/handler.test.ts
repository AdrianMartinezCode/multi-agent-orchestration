import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { test } from "node:test";
import { handle } from "../src/handler.ts";

appendFileSync(new URL("../handler-test.log", import.meta.url), "run\n");

test("handle answers the mean", () => {
  assert.deepEqual(handle([1, 2, 6]), { status: 200, body: 3 });
});
