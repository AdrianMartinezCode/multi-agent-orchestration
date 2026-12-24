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

/**
 * Checks `actual` (already masked) against `key` of the golden file.
 *
 * For a key whose value is an object of answers (one per case) that is asked
 * in several tests, the returned function has two more checks, each
 * independent of the others (so one test may run alone with `-t`):
 * `check.part(key, answers)` compares one test's answers with their part of
 * the entry, and `check.names(key, names)` compares the entry's case names
 * with the names the code asks, so a missing or an extra case fails.
 */
export function golden(file: string) {
  const saved: Record<string, unknown> = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : {};
  const recording = () => process.env.GOLDEN_RECORD === "1";
  // A key is rewritten only when its value changed, so recording leaves
  // untouched keys (and their key order) as saved.
  const record = (key: string, actual: unknown) => {
    const value = JSON.parse(JSON.stringify(actual));
    if (!isDeepStrictEqual(saved[key], value)) {
      saved[key] = value;
      writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
    }
  };
  const entry = (key: string) => {
    expect(
      key in saved,
      `${basename(file)} has no "${key}"; record it with GOLDEN_RECORD=1`,
    ).toBe(true);
    return saved[key] as Record<string, unknown>;
  };
  const check = (key: string, actual: unknown) => {
    if (recording()) record(key, actual);
    expect(
      key in saved,
      `${basename(file)} has no "${key}"; record it with GOLDEN_RECORD=1`,
    ).toBe(true);
    expect(actual).toEqual(saved[key]);
  };
  const part = (key: string, answers: Record<string, unknown>) => {
    if (recording()) {
      const old = (saved[key] ?? {}) as Record<string, unknown>;
      record(key, { ...old, ...answers });
    }
    const whole = entry(key);
    // A case the entry lacks stays out of `expected`, so it fails as extra.
    const expected = Object.fromEntries(
      Object.keys(answers)
        .filter((name) => name in whole)
        .map((name) => [name, whole[name]]),
    );
    expect(answers, `${basename(file)} "${key}"`).toEqual(expected);
  };
  const names = (key: string, asked: string[]) => {
    if (recording()) {
      // Drops what is no longer asked and puts the cases in the asked order.
      const old = (saved[key] ?? {}) as Record<string, unknown>;
      record(
        key,
        Object.fromEntries(
          asked.filter((name) => name in old).map((name) => [name, old[name]]),
        ),
      );
    }
    const whole = entry(key);
    const askedSet = new Set(asked);
    expect(
      {
        missing: asked.filter((name) => !(name in whole)),
        extra: Object.keys(whole).filter((name) => !askedSet.has(name)),
      },
      `${basename(file)} "${key}": cases recorded and cases asked`,
    ).toEqual({ missing: [], extra: [] });
  };
  return Object.assign(check, { part, names });
}
