// The layer rules of docs/plan/hexagonal/README.md (ADR 0142). Every
// `src/**/*.ts` is classified by its path (core/domain, ports, core/app,
// features/<id>/{domain,ports,app,adapters}, adapters/<tech>, contract, sdk,
// main) and `web/src` may import only `src/contract/`. Any violation fails,
// an unplaced file included.
// Scan limits: static specifiers only (scripts/lib/specifiers.ts), banned
// calls by text with comments removed; computed imports need review.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { classify, findViolations } from "./layers/rules.ts";

const root = join(import.meta.dirname, "..");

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

it("no file breaks a layer rule", () => {
  expect(findViolations(sources()), "layer violations").toEqual([]);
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
      'import { h } from "../http/h.ts";', // another adapter: fine
      'import { s } from "./other.ts";',
      'import { r } from "../../features/adapter-registry.ts";', // fine
      'import { z } from "../../main/z.ts";', // adapters never import main
      'import { t } from "../../features/plans/app/t.ts";', // not the bridge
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
    "src/features/types.ts": [
      'import type { A } from "../core/domain/a.ts";', // fine
      'import type { P } from "../core/app/p.ts";', // fine
      'import { reg } from "./registry.ts";', // bridge to bridge: fine
      'import type { H } from "hono";', // core imports this file
      'import { e } from "./plans/adapters/e.ts";', // a feature's own file
      'import type { M } from "./adapter-types.ts";', // adapter slots
    ].join("\n"),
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
    "external: src/features/types.ts -> hono",
    "external: src/ports/r.ts -> hono",
    "import: src/adapters/sql/s.ts -> src/features/plans/app/t.ts",
    "import: src/adapters/sql/s.ts -> src/main/z.ts",
    "import: src/core/app/p.ts -> src/features/adapter-types.ts",
    "import: src/core/app/p.ts -> src/features/memory/app/m.ts",
    "import: src/core/domain/a.ts -> src/core/app/p.ts",
    "import: src/features/plans/app/t.ts -> src/features/plans/adapters/e.ts",
    "import: src/features/plans/app/t.ts -> src/features/questions/domain/q.ts",
    "import: src/features/types.ts -> src/features/adapter-types.ts",
    "import: src/features/types.ts -> src/features/plans/adapters/e.ts",
    "import: src/ports/r.ts -> src/adapters/sql/s.ts",
    "import: src/sdk/s.ts -> src/core/app/p.ts",
    "unplaced: src/loose.ts",
    "web: web/src/w.ts -> src/types.ts",
  ]);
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
