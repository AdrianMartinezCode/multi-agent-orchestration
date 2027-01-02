import assert from "node:assert/strict";
import { test } from "node:test";
import { handle } from "../src/handler.ts";

test("converts both ways", () => {
  assert.deepEqual(handle("POST", "/roman", { number: 14 }), {
    status: 200,
    body: { roman: "XIV" },
  });
  assert.deepEqual(handle("POST", "/number", { roman: "XIV" }), {
    status: 200,
    body: { number: 14 },
  });
});

test("rejects a bad or missing body with 400", () => {
  for (const body of [undefined, null, "14", [], { number: "14" }]) {
    assert.equal(handle("POST", "/roman", body).status, 400);
    assert.equal(handle("POST", "/number", body).status, 400);
  }
  assert.equal(handle("POST", "/roman", { number: 4000 }).status, 400);
  assert.equal(handle("POST", "/number", { roman: "IIII" }).status, 400);
});

test("an unknown route is 404", () => {
  assert.equal(handle("GET", "/roman").status, 404);
  assert.equal(handle("POST", "/nope").status, 404);
});
