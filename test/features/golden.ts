// Golden records for the feature-module refactor, recorded like
// test/chain/golden.test.ts: GOLDEN_RECORD=1 rewrites a key, otherwise a
// missing key or a different value fails. Record with
// `pnpm golden:record <golden test file>...` (ADR 0141).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { expect } from "vitest";

/** Replaces what changes between runs: temp paths, generated ids, times. */
export class Masker {
  private readonly labels = new Map<string, string>();
  private readonly counts = new Map<string, number>();

  constructor(private readonly root: string) {}

  /** The same id gets the same label (`<task0>`, `<fb1>`) in every call. */
  private label(id: string, kind: string): string {
    let l = this.labels.get(id);
    if (!l) {
      const n = this.counts.get(kind) ?? 0;
      this.counts.set(kind, n + 1);
      l = `<${kind}${n}>`;
      this.labels.set(id, l);
    }
    return l;
  }

  mask<T>(value: T): T {
    const text = JSON.stringify(value)
      .replaceAll(this.root, "<root>")
      .replace(/\d{4}-\d\d-\d\d[T ][\d:.]+Z?/g, "<time>")
      .replace(/"(\w*[aA]t|ts|time)":\d{9,}/g, '"$1":"<time>"')
      .replace(/"(\w*[dD]uration\w*|\w*Ms)":\d+(\.\d+)?/g, '"$1":"<ms>"')
      // The rules version: its hash and each rule file's, which change with any rule edit.
      .replace(/"hash":"[0-9a-f]{64}"/g, '"hash":"<sha256>"')
      .replace(/("[\w/.-]+\.pl"):"[0-9a-f]{64}"/g, '$1:"<sha256>"')
      .replace(/"clauseCount":\d+/g, '"clauseCount":"<n>"')
      // Seeded traces are gzipped; their size follows the rules and the seed's times.
      .replace(/"tracesBytes":\d+/g, '"tracesBytes":"<bytes>"')
      .replace(
        /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g,
        (m) => this.label(m, "uuid"),
      )
      .replace(/\bfb_[0-9a-f]{8}\b/g, (m) => this.label(m, "fb"))
      .replace(/\bt_[0-9a-f]{8}\b/g, (m) => this.label(m, "task"));
    return JSON.parse(text) as T;
  }
}

/**
 * Checks the names in `actual` against `key` of the golden file in any order:
 * for a list whose order a later phase changes on purpose (ADR 0132).
 */
export function sameNames(saved: unknown, actual: string[]) {
  expect([...actual].sort()).toEqual([...(saved as string[])].sort());
}

/** Checks `actual` (already masked) against `key` of the golden file. */
export function golden(file: string) {
  const saved: Record<string, unknown> = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : {};
  return (key: string, actual: unknown) => {
    if (process.env.GOLDEN_RECORD === "1") {
      // A key is rewritten only when its value changed, so recording leaves
      // untouched keys (and their key order) as saved.
      const value = JSON.parse(JSON.stringify(actual));
      if (!isDeepStrictEqual(saved[key], value)) {
        saved[key] = value;
        writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
      }
    }
    expect(
      key in saved,
      `${basename(file)} has no "${key}"; record it with GOLDEN_RECORD=1`,
    ).toBe(true);
    expect(actual).toEqual(saved[key]);
  };
}
