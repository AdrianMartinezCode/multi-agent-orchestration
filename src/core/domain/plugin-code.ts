// What a plugin's own code may import (ADR 0154): `node:*` and files inside
// its `.agentbus/` folder, nothing else, so the files the trust hash pins are
// every file the code can load. Pure: the adapter reads the files and the
// folders; this reads text and paths. The scan is a regex, deliberately
// conservative: it also sees an import written inside a comment or a string.
import { dirname, isAbsolute, relative, resolve } from "node:path";

/** Whether `path` is `dir` or below it. */
export function within(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** What an import of a source file names. */
export type ImportRef =
  | { kind: "specifier"; specifier: string }
  | { kind: "dynamic" };

/** `import x from "y"`, `import "y"`, `export * from "y"` and `export { x } from "y"`. */
const STATIC =
  /\b(?:import|export)\b[^'"`;()]*?\bfrom\s*(['"])([^'"\n]*)\1|\bimport\s*(['"])([^'"\n]*)\3/g;
/** `import(...)`, `require(...)` and `createRequire`: loads whatever the string names, so none is allowed. */
const DYNAMIC = /\bimport\s*\(|\brequire\s*\(|\bcreateRequire\b/;

/** Every module `source` imports; one `dynamic` entry when it loads code another way. */
export function importRefs(source: string): ImportRef[] {
  const refs: ImportRef[] = [];
  for (const m of source.matchAll(STATIC)) {
    refs.push({ kind: "specifier", specifier: m[2] ?? m[4] ?? "" });
  }
  if (DYNAMIC.test(source)) refs.push({ kind: "dynamic" });
  return refs;
}

/** What a specifier means for a file at `from`: a built-in, a path, or a package (or a URL: only paths are files). */
export type ImportTarget =
  | { kind: "node" }
  | { kind: "path"; path: string }
  | { kind: "package" };

export function importTarget(specifier: string, from: string): ImportTarget {
  if (specifier.startsWith("node:")) return { kind: "node" };
  const bare = specifier.replace(/[?#].*$/, "");
  if (isAbsolute(bare)) return { kind: "path", path: resolve(bare) };
  if (bare === "." || bare === ".." || /^\.\.?[/\\]/.test(bare)) {
    return { kind: "path", path: resolve(dirname(from), bare) };
  }
  return { kind: "package" };
}
