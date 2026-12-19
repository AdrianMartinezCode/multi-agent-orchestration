// The layer rules of docs/plan/hexagonal/README.md ("Layer rules"), as pure
// functions over file paths and sources. Used by test/layers.test.ts.
import { posix } from "node:path";
import { findSpecifiers, maskComments } from "../../scripts/lib/specifiers.ts";

export type Layer =
  | "domain"
  | "ports"
  | "app"
  | "adapters"
  | "contract"
  | "sdk"
  | "main"
  | "bridge"
  | "adapter-bridge"
  | "feature-index"
  | "unplaced";

export interface Place {
  layer: Layer;
  /** The feature id, for files under `src/features/<id>/`. */
  feature?: string;
  /** The adapter technology, for `src/adapters/<tech>/`. */
  tech?: string;
}

/** The feature bridge: core may import these (ADR 0128, 0130, 0132). */
const BRIDGE = new Set([
  "src/features/registry.ts",
  "src/features/types.ts",
  "src/features/context.ts",
]);

/**
 * The adapter side of the feature contract (ADR 0142): the routes, migrations,
 * CLI and store slots and their lookup. Only adapters, `main` and the feature
 * entries may import them; core never does.
 */
const ADAPTER_BRIDGE = new Set([
  "src/features/adapter-types.ts",
  "src/features/adapter-registry.ts",
]);

/** Where `file` (repo-relative, posix) sits; "unplaced" while it is in no layer. */
export function classify(file: string): Place {
  if (BRIDGE.has(file)) return { layer: "bridge" };
  if (ADAPTER_BRIDGE.has(file)) return { layer: "adapter-bridge" };
  if (file === "src/features/list.ts") return { layer: "feature-index" };
  if (file.startsWith("src/core/domain/")) return { layer: "domain" };
  if (file.startsWith("src/core/app/")) return { layer: "app" };
  if (file.startsWith("src/ports/")) return { layer: "ports" };
  const inFeature = /^src\/features\/([^/]+)\/(domain|ports|app|adapters)\//;
  const f = inFeature.exec(file);
  if (f?.[1] && f[2]) {
    return { layer: f[2] as Layer, feature: f[1] };
  }
  const index = /^src\/features\/([^/]+)\/index\.ts$/.exec(file);
  if (index?.[1]) return { layer: "feature-index", feature: index[1] };
  const tech = /^src\/adapters\/([^/]+)\//.exec(file);
  if (tech?.[1]) return { layer: "adapters", tech: tech[1] };
  // The one-line entry `tsx src/cli.ts` runs (package.json, the systemd unit).
  if (file === "src/cli.ts") return { layer: "main" };
  const top = /^src\/(contract|sdk|main)\//.exec(file);
  if (top?.[1]) return { layer: top[1] as Layer };
  return { layer: "unplaced" };
}

/** `node:` modules a domain or app file may use: pure string work. */
// node:util for isDeepStrictEqual, a pure comparison (the plans tool uses it).
// node:crypto for hashing (blob sha, result hash, split of an id): deterministic, no I/O (evals judge).
const PURE_EXTERNALS = new Set([
  "node:path",
  "node:path/posix",
  "node:util",
  "node:crypto",
]);

/** Features each feature names in `dependsOn`, read from its `index.ts`. */
export function featureDeps(files: Record<string, string>) {
  const deps = new Map<string, string[]>();
  for (const [file, source] of Object.entries(files)) {
    const id = /^src\/features\/([^/]+)\/index\.ts$/.exec(file)?.[1];
    const list = /\bdependsOn\s*:\s*\[([^\]]*)\]/.exec(source)?.[1];
    if (id && list) {
      deps.set(
        id,
        [...list.matchAll(/["']([^"']+)["']/g)].flatMap((m) => m[1] ?? []),
      );
    }
  }
  return deps;
}

/** Whether a file at `from` may import one at `to`, by the plan's table. */
function mayImport(from: Place, to: Place, deps: string[]): boolean {
  const coreDomain = to.layer === "domain" && !to.feature;
  const corePorts = to.layer === "ports" && !to.feature;
  const own = (...layers: Layer[]) =>
    from.feature !== undefined &&
    to.feature === from.feature &&
    layers.includes(to.layer);
  const dep = (...layers: Layer[]) =>
    to.feature !== undefined &&
    deps.includes(to.feature) &&
    layers.includes(to.layer);
  // Outside src/features/, only main (it wires the features) and contract (it
  // re-exports their page types) reach a feature's own files; everything else
  // goes through the bridge (ADR 0139, folded in from core-imports.test.ts).
  if (
    to.feature !== undefined &&
    from.feature === undefined &&
    !["main", "contract", "feature-index"].includes(from.layer)
  ) {
    return false;
  }
  if (to.layer === "adapter-bridge") {
    return ["adapters", "main", "feature-index", "adapter-bridge"].includes(
      from.layer,
    );
  }
  switch (from.layer) {
    case "domain":
      return coreDomain || own("domain");
    case "ports":
      return coreDomain || corePorts || own("domain", "ports");
    case "app":
      return (
        coreDomain ||
        corePorts ||
        (to.layer === "app" && !to.feature) ||
        to.layer === "bridge" ||
        own("domain", "ports", "app") ||
        // A feature's app may use the app of a feature it names in dependsOn,
        // as core/app files use each other (feedback uses memory's notes).
        dep("domain", "ports", "app")
      );
    case "contract":
      // The page's types, re-exported from where the server defines them;
      // never from an adapter or main (the shapes adapters build live here).
      return ["domain", "ports", "app", "contract"].includes(to.layer);
    case "sdk":
      return (
        coreDomain || corePorts || to.layer === "contract" || to.layer === "sdk"
      );
    case "adapters":
      // Adapters may use each other (the HTTP app reads definitions, a feature's
      // CLI command extends the CLI's): that coupling stays outside the core.
      // Only main, the composition root, is out of reach (ADR 0142).
      return to.layer !== "main";
    case "bridge":
      // Core imports these, so they may reach only what core may, plus the
      // feature list: never hono, SQLite or a feature's own files (ADR 0142
      // Decision 4; adapter slots live in adapter-types.ts).
      return (
        coreDomain ||
        corePorts ||
        (to.layer === "app" && !to.feature) ||
        to.layer === "bridge" ||
        to.layer === "feature-index"
      );
    default:
      return true; // main, feature index, unplaced
  }
}

/** Whether a file in `layer` may import the package or `node:` module `spec`. */
function externalAllowed(layer: Layer, spec: string): boolean {
  if (layer === "domain" || layer === "app") return PURE_EXTERNALS.has(spec);
  return [
    "adapters",
    "main",
    "adapter-bridge",
    "feature-index",
    "unplaced",
  ].includes(layer);
}

/** Calls and reads that make domain and app code impure. */
const BANNED: [name: string, pattern: RegExp][] = [
  ["process.env", /\bprocess\.env\b/],
  ["Date.now()", /\bDate\.now\s*\(/],
  ["new Date()", /\bnew Date\(\s*\)/],
  ["setTimeout()", /\bsetTimeout\s*\(/],
  ["setInterval()", /\bsetInterval\s*\(/],
  ["Math.random()", /\bMath\.random\s*\(/],
];

function srcViolations(
  file: string,
  source: string,
  deps: Map<string, string[]>,
): string[] {
  const from = classify(file);
  if (from.layer === "unplaced") return [`unplaced: ${file}`];
  const out: string[] = [];
  const mine = (from.feature && deps.get(from.feature)) || [];
  for (const { spec } of findSpecifiers(source)) {
    if (spec.startsWith(".")) {
      const target = posix.join(posix.dirname(file), spec);
      if (!mayImport(from, classify(target), mine)) {
        out.push(`import: ${file} -> ${target}`);
      }
    } else if (!externalAllowed(from.layer, spec)) {
      out.push(`external: ${file} -> ${spec}`);
    }
  }
  if (from.layer === "domain" || from.layer === "app") {
    const code = maskComments(source);
    for (const [name, pattern] of BANNED) {
      if (pattern.test(code)) out.push(`call: ${file} -> ${name}`);
    }
  }
  return out;
}

/** The page imports only `src/contract/` from the server tree. */
function webViolations(file: string, source: string): string[] {
  const out: string[] = [];
  for (const { spec } of findSpecifiers(source)) {
    if (!spec.startsWith(".")) continue;
    const target = posix.join(posix.dirname(file), spec);
    if (target.startsWith("src/") && !target.startsWith("src/contract/")) {
      out.push(`web: ${file} -> ${target}`);
    }
  }
  return out;
}

/** Every violation in `files` (repo-relative path to source), sorted, one line each. */
export function findViolations(files: Record<string, string>): string[] {
  const deps = featureDeps(files);
  const out = new Set<string>();
  for (const [file, source] of Object.entries(files)) {
    const found = file.startsWith("web/src/")
      ? webViolations(file, source)
      : srcViolations(file, source, deps);
    for (const v of found) out.add(v);
  }
  return [...out].sort();
}
