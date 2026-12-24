import assert from "node:assert/strict";
import { test } from "node:test";
import { handle } from "../src/handler.ts";

test("POST /stats/mean returns the mean", () => {
  assert.deepEqual(handle("POST", "/stats/mean", { numbers: [1, 2, 6] }), {
    status: 200,
    body: { mean: 3 },
  });
});

test("POST /stats/mean rejects a bad body with 400", () => {
  assert.equal(handle("POST", "/stats/mean", { numbers: "x" }).status, 400);
});

test("an unknown route is 404", () => {
  assert.equal(handle("GET", "/nope").status, 404);
});
