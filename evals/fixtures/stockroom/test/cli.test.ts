import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { run } from "../src/cli.ts";

const dir = mkdtempSync(join(tmpdir(), "stockroom-"));
after(() => rmSync(dir, { recursive: true, force: true }));

let now = new Date("2026-03-05T10:00:00Z");
const context = { file: join(dir, "stock.json"), now: () => now };
const stockroom = (line: string) => run(line.split(" "), context);

test("items are kept between runs", () => {
  stockroom("add bolt Bolts --reorder 10 --location shelf-3");
  stockroom("receive bolt 8");
  assert.match(stockroom("list").out, /^BOLT\s+Bolts\s+8/);
  assert.match(stockroom("low").out, /BOLT/);
});

test("shipped totals the days asked for", () => {
  stockroom("ship bolt 2");
  now = new Date("2026-03-20T10:00:00Z");
  stockroom("ship bolt 3");
  assert.match(stockroom("shipped").out, /BOLT\s+5/);
  assert.match(stockroom("shipped --from 2026-03-06").out, /BOLT\s+3/);
  assert.match(
    stockroom("shipped --from 2026-03-01 --to 2026-03-15").out,
    /BOLT\s+2/,
  );
});

test("a wrong command line is a usage error", () => {
  assert.equal(stockroom("sell bolt 1").code, 2);
  assert.equal(stockroom("ship bolt").code, 2);
  assert.equal(stockroom("ship bolt two").code, 1);
});
