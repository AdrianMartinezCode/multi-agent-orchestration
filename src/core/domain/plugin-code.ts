// What a plugin's own code may import (ADR 0154): `node:*` and files inside
// its `.agentbus/` folder, nothing else, so the files the trust hash pins are
// every file the code can load. Pure: the adapter reads the files and the
// folders; this reads paths. The imports of a file are found in plugin-imports.ts.
import { dirname, isAbsolute, relative, resolve } from "node:path";

/** Whether `path` is `dir` or below it. */
export function within(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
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
