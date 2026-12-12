// Core files import nothing under `src/features/` except the bridge (ADR 0139).
// Core is every `src/**/*.ts` outside `src/features/`. The scan reads static
// specifiers only: `import … from "x"`, `import "x"`, `export … from "x"` and
// `import("x")` with a string literal, after comments are stripped. It CANNOT
// catch computed specifiers (a template literal or a variable), `require`, or
// paths built at runtime; those need review, not this test.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { expect, it } from "vitest";

/** The only feature files core may import, each with why (ADR 0128, 0130, 0132). */
const ALLOWED: Record<string, string> = {
  "src/features/registry.ts": "the bridge: lookups only, lazy getter inside",
  "src/features/types.ts": "the bridge: contract types only",
  "src/features/adapter-registry.ts":
    "the adapter slots (routes, migrations, cli, stores): read by adapters/http, sqlite and cli only, which this test counts as core; test/layers.test.ts bars core/app and core/domain",
  "src/features/memory/adapters/fs.ts":
    "the memory file adapter, built by main/features.ts (test/layers.test.ts keeps core/app and core/domain out of feature files)",
  "src/features/memory/app/files.ts":
    "binds the memory file port, called by main/features.ts (same note)",
  "src/features/context.ts":
    "the context slot: folds registry.features, names no feature",
  "src/features/memory/app/view.ts":
    "the memory view type, re-exported type-only by src/contract/wire.ts for the page's agent details",
  "src/features/plans/ports/store.ts":
    "the plan port types: the adaptive workflow kind, its plan view and the run reader read plans (hexagonal phase 8 moves the kind into the plans feature)",
};

const SPECIFIER =
  /\b(?:import|export)\b[^"'`;]*?\bfrom\s*["']([^"']+)["']|\bimport\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;

/** The `src/features/*` files `source` imports, as repo-relative paths; `file` is its own path. */
function featureImports(file: string, source: string): string[] {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
  const found = new Set<string>();
  for (const m of code.matchAll(SPECIFIER)) {
    const spec = (m[1] ?? m[2] ?? m[3] ?? "").replaceAll("\\", "/");
    if (!spec.startsWith(".")) continue;
    const target = posix.join(dirname(file), spec);
    if (target.startsWith("src/features/")) found.add(target);
  }
  return [...found].sort();
}

/** Every core file with the feature files it imports. */
function coreImports(): Map<string, string[]> {
  const root = join(import.meta.dirname, "..");
  const out = new Map<string, string[]>();
  for (const rel of readdirSync(join(root, "src"), { recursive: true })) {
    const file = `src/${String(rel).replaceAll("\\", "/")}`;
    if (!file.endsWith(".ts") || file.startsWith("src/features/")) continue;
    const imports = featureImports(
      file,
      readFileSync(join(root, file), "utf8"),
    );
    if (imports.length > 0) out.set(file, imports);
  }
  return out;
}

it("core files import only the bridge files of src/features/", () => {
  const offenders = [...coreImports()].flatMap(([file, imports]) =>
    imports.filter((i) => !(i in ALLOWED)).map((i) => `${file} -> ${i}`),
  );
  expect(offenders, "core imports outside the allow-list").toEqual([]);
});

it("every allow-list entry is still imported by a core file", () => {
  const used = new Set([...coreImports().values()].flat());
  const stale = Object.keys(ALLOWED).filter((e) => !used.has(e));
  expect(stale, "allow-list entries no core file imports").toEqual([]);
});

it("the scanner reads re-exports and dynamic imports, not comments", () => {
  const source = [
    "// src/features/x.ts",
    "/* import { y } from '../features/y.ts'; */",
    'export { x } from "../features/a/b.ts";',
    'const c = await import("../features/a/c.ts");',
    'import { z } from "node:path";',
    'import { w } from "./local.ts";',
  ].join("\n");
  expect(featureImports("src/foo/bar.ts", source)).toEqual([
    "src/features/a/b.ts",
    "src/features/a/c.ts",
  ]);
});
