// The layer rules of docs/plan/hexagonal/README.md, as a ratchet. Every
// `src/**/*.ts` is classified by its path (core/domain, ports, core/app,
// features/<id>/{domain,ports,app,adapters}, adapters/<tech>, contract, sdk,
// main); a file in none is "unplaced". Violations, unplaced files included,
// are listed in test/layers-baseline.json. The test fails on a violation the
// baseline does not list and on a baseline entry that no longer occurs, so
// each phase can only shrink the file. Re-record it after a move with
// `pnpm layers:record` (LAYERS_RECORD=1) and read the diff.
// Scan limits: static specifiers only (scripts/lib/specifiers.ts), banned
// calls by text with comments removed; computed imports need review.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { classify, diffBaseline, findViolations } from "./layers/rules.ts";

const root = join(import.meta.dirname, "..");
const BASELINE = join(root, "test", "layers-baseline.json");
const HOW = "Recorded by `pnpm layers:record`; each phase shrinks it.";

/** `src/**\/*.ts` and `web/src/**\/*.{ts,tsx}` as repo-relative path to source. */
function sources(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [dir, ext] of [
    ["src", /\.ts$/],
    ["web/src", /\.tsx?$/],
  ] as const) {
    for (const rel of readdirSync(join(root, dir), { recursive: true })) {
      const file = `${dir}/${String(rel).replaceAll("\\", "/")}`;
      if (ext.test(file)) out[file] = readFileSync(join(root, file), "utf8");
    }
  }
  return out;
}

const found = findViolations(sources());
if (process.env.LAYERS_RECORD) {
  const text = JSON.stringify({ about: HOW, entries: found }, null, 2);
  writeFileSync(BASELINE, `${text}\n`);
}
const baseline: string[] = JSON.parse(readFileSync(BASELINE, "utf8")).entries;

it("no layer violation is missing from the baseline", () => {
  expect(
    diffBaseline(found, baseline).added,
    "new violations: fix them, or (for a move) run pnpm layers:record",
  ).toEqual([]);
});

it("every baseline entry still occurs", () => {
  expect(
    diffBaseline(found, baseline).stale,
    "stale baseline entries: run pnpm layers:record",
  ).toEqual([]);
});

it("the baseline is sorted and has no duplicates", () => {
  expect(baseline).toEqual([...new Set(baseline)].sort());
});

it("the scanner applies the rules table, comments and externals", () => {
  const files = {
    "src/loose.ts": 'import { a } from "./core/domain/a.ts";',
    "src/core/domain/a.ts": [
      'import { b } from "./b.ts";', // fine
      'import { p } from "../app/p.ts";', // domain -> app
      'import { fs } from "node:fs";', // not pure
      'import path from "node:path";', // fine
      "// import x from './../../main/x.ts'; Date.now()",
      "export const t = Date.now() + Math.random();",
      "export const d = new Date(0);", // has an argument: fine
      "export const n = new Date();",
      "setTimeout(() => {}, 1);",
      "setInterval(() => {}, 1);",
    ].join("\n"),
    "src/core/app/p.ts": [
      'import { a } from "../domain/a.ts";',
      'import { r } from "../../ports/r.ts";',
      'import { reg } from "../../features/registry.ts";',
      'import type { M } from "../../features/adapter-types.ts";', // adapter slots
      'import { m } from "../../features/memory/app/m.ts";', // not the bridge
      "const e = process.env.HOME;",
    ].join("\n"),
    "src/ports/r.ts":
      'import type { H } from "hono";\nimport "../adapters/sql/s.ts";',
    "src/adapters/sql/s.ts": [
      'import Database from "better-sqlite3";',
      'import { a } from "../../core/app/p.ts";',
      'import { h } from "../http/h.ts";', // another group
      'import { s } from "./other.ts";',
      'import { r } from "../../features/adapter-registry.ts";', // fine
      'import { z } from "../../main/z.ts";', // adapters never import main
    ].join("\n"),
    "src/features/plans/app/t.ts": [
      'import { d } from "../domain/d.ts";',
      'import { w } from "../../workflows/domain/w.ts";', // dependsOn
      'import { q } from "../../questions/domain/q.ts";', // not in dependsOn
      'import { e } from "../adapters/e.ts";', // app -> own adapters
    ].join("\n"),
    "src/features/plans/index.ts":
      'export const f = { dependsOn: ["workflows"] };',
    "src/contract/c.ts":
      'import type { A } from "../core/domain/a.ts";\nimport "node:path";',
    "src/sdk/s.ts":
      'import type { R } from "../ports/r.ts";\nimport "../core/app/p.ts";',
    "src/main/m.ts": 'import "../adapters/sql/s.ts";\nimport "hono";',
    "web/src/w.ts": [
      'import type { C } from "../../src/contract/c.ts";',
      'import type { T } from "../../src/types.ts";',
      'import { x } from "./x.ts";',
    ].join("\n"),
  };
  expect(findViolations(files)).toEqual([
    "call: src/core/app/p.ts -> process.env",
    "call: src/core/domain/a.ts -> Date.now()",
    "call: src/core/domain/a.ts -> Math.random()",
    "call: src/core/domain/a.ts -> new Date()",
    "call: src/core/domain/a.ts -> setInterval()",
    "call: src/core/domain/a.ts -> setTimeout()",
    "external: src/contract/c.ts -> node:path",
    "external: src/core/domain/a.ts -> node:fs",
    "external: src/ports/r.ts -> hono",
    "import: src/adapters/sql/s.ts -> src/adapters/http/h.ts",
    "import: src/adapters/sql/s.ts -> src/main/z.ts",
    "import: src/core/app/p.ts -> src/features/adapter-types.ts",
    "import: src/core/app/p.ts -> src/features/memory/app/m.ts",
    "import: src/core/domain/a.ts -> src/core/app/p.ts",
    "import: src/features/plans/app/t.ts -> src/features/plans/adapters/e.ts",
    "import: src/features/plans/app/t.ts -> src/features/questions/domain/q.ts",
    "import: src/ports/r.ts -> src/adapters/sql/s.ts",
    "import: src/sdk/s.ts -> src/core/app/p.ts",
    "unplaced: src/loose.ts",
    "web: web/src/w.ts -> src/types.ts",
  ]);
});

it("a new violation and a stale entry both show in the diff", () => {
  const baseline = ["unplaced: src/a.ts", "unplaced: src/gone.ts"];
  expect(
    diffBaseline(["unplaced: src/a.ts", "unplaced: src/new.ts"], baseline),
  ).toEqual({
    added: ["unplaced: src/new.ts"],
    stale: ["unplaced: src/gone.ts"],
  });
});

it("classifies paths into layers", () => {
  const layer = (f: string) => classify(f).layer;
  expect(layer("src/core/domain/x.ts")).toBe("domain");
  expect(layer("src/features/memory/adapters/x.ts")).toBe("adapters");
  expect(layer("src/features/memory/index.ts")).toBe("feature-index");
  expect(layer("src/features/registry.ts")).toBe("bridge");
  expect(layer("src/features/adapter-types.ts")).toBe("adapter-bridge");
  expect(layer("src/features/adapter-registry.ts")).toBe("adapter-bridge");
  expect(layer("src/features/list.ts")).toBe("feature-index");
  expect(layer("src/features/memory/files.ts")).toBe("unplaced");
  expect(layer("src/ports/store/store.ts")).toBe("ports");
  expect(layer("src/adapters/sqlite/rows.ts")).toBe("adapters");
  expect(layer("src/act.ts")).toBe("unplaced");
  expect(layer("src/core/app/act.ts")).toBe("app");
});
