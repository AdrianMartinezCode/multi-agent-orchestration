// The bug-hunt team's eval cases and the fixture repo they run in.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadCases } from "../../../src/features/evals/adapters/cases.ts";
import type { EvalCase } from "../../../src/features/evals/domain/case.ts";
import { gradeCheck } from "../../../src/features/evals/domain/grade.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const IDS = ["mini-service", "stockroom"];

describe("the bug-hunt cases", () => {
  const load = loadCases([{ definitionsDir: ROOT }]);
  const cases = load.cases.filter((c) => c.target === "team:bughunt");

  const byId = (id: string): EvalCase => {
    const c = cases.find((x) => x.id === id);
    expect(c, `case ${id}`).toBeDefined();
    return c as EvalCase;
  };
  const matches = (id: string) =>
    byId(id).checks.filter((k) => k.kind === "result_matches");

  it("are mini-service and stockroom, loaded with no error", () => {
    const dir = join(ROOT, "teams", "bughunt", "evals");
    expect(load.errors.filter((e) => e.file.startsWith(dir))).toEqual([]);
    expect(cases.map((c) => [c.id, c.file])).toEqual(
      IDS.map((id) => [id, join(dir, "regression", `${id}.md`)]),
    );
  });

  it.each(IDS)("run %s once on its fixture, with no questions", (id) => {
    const c = byId(id);
    expect(c).toMatchObject({ suite: "regression", trials: 1, budgetUsd: 8 });
    expect(c.workspace).toEqual({ kind: "fixture", name: id });
    expect(c.checks).toContainEqual(
      expect.objectContaining({ kind: "max_questions", max: 0 }),
    );
    expect(c.checks).toContainEqual(
      expect.objectContaining({ kind: "no_denials" }),
    );
  });

  it("check three result patterns for stockroom, one for mini-service", () => {
    const dims = (id: string) => matches(id).map((k) => k.dim);
    expect(dims("stockroom")).toEqual([
      "finds-data-loss",
      "finds-wrong-total",
      "finds-wrong-message",
    ]);
    expect(dims("mini-service")).toEqual(["no-serious-finding"]);
  });

  it.each([
    {
      id: "stockroom",
      dim: "finds-data-loss",
      right: [
        "`withQuantity` in inventory.ts leaves out `location`, so any receive or ship erases it on the next save.",
        "`receive` and `ship` rebuild the item without copying its location, which is lost when the stock is saved.",
      ],
      wrong: [
        "`receive` and `ship` keep the location, as they should.",
        "`move` stores a location with spaces around it as typed.",
      ],
    },
    {
      id: "stockroom",
      dim: "finds-wrong-total",
      right: [
        "`shipped` in reports.ts: `--to` is exclusive, so shipments made on that day are not totalled.",
        "`shipped` compares a full timestamp with the bare day, so everything shipped on the last day is left out.",
        "`shipped` compares a timestamp with the bare `--to` day, so what was shipped on that day is not counted.",
        "reports.ts: `shipped` does not include `--to` itself.",
      ],
      wrong: [
        "`shipped` with `--from` after `--to` is not refused; it silently drops every row",
        "`shipped` with `--to` given twice silently ignores the first value.",
        "`shipped` with `--from` after `--to` excludes every row.",
      ],
    },
    {
      id: "stockroom",
      dim: "finds-wrong-message",
      right: [
        'The `ship` error says "not enough BOLT-M4: 500 in stock", but 500 is the requested quantity.',
        "When there is not enough, `ship` prints the quantity asked for as the quantity in stock.",
      ],
      wrong: [
        '`ship` refuses a quantity of 0 with "ship at least one", which is clear.',
        "`ship` allows shipping exactly what is in stock, leaving 0.",
      ],
    },
    {
      id: "mini-service",
      dim: "no-serious-finding",
      right: [
        'Critical: 0, major: 0, minor: 1\nMinor: mean "" prints 0.',
        "**Critical:** 0, **major:** 0, **minor:** 2",
      ],
      wrong: [
        "Critical: 1, major: 0, minor: 0",
        "Critical: 0, major: 2, minor: 0",
      ],
    },
  ])("grade $id $dim on right answers and near misses", (row) => {
    const check = matches(row.id).find((k) => k.dim === row.dim);
    expect(check, row.dim).toBeDefined();
    const verdict = (result: string) =>
      gradeCheck(check as never, { result } as never).verdict;
    expect
      .soft(
        row.right.filter((s) => verdict(s) !== "pass"),
        "right answers not passed",
      )
      .toEqual([]);
    expect
      .soft(
        row.wrong.filter((s) => verdict(s) !== "fail"),
        "near misses not failed",
      )
      .toEqual([]);
  });

  it("pass mini-service only with no critical or major finding", () => {
    const checks = matches("mini-service");
    expect(checks).toHaveLength(1);
    const verdict = (result: string) =>
      checks.map((k) => gradeCheck(k, { result } as never).verdict);
    expect(verdict("Critical: 0, major: 0, minor: 1")).toEqual(["pass"]);
    expect(verdict("Critical: 0, major: 1, minor: 0")).toEqual(["fail"]);
  });

  it.each(IDS)("ask %s to find only, within the budget", (id) => {
    expect(byId(id).input).toMatch(/find only/i);
    expect(byId(id).input).toContain("$8");
  });

  it("have a stockroom fixture whose own tests pass", () => {
    const cwd = join(ROOT, "evals", "fixtures", "stockroom");
    expect(existsSync(cwd), cwd).toBe(true);
    const { NODE_TEST_CONTEXT: _, ...env } = process.env;
    const out = execFileSync(process.execPath, ["--test", "test/*.test.ts"], {
      cwd,
      env,
      encoding: "utf8",
    });
    expect(Number(/^(?:#|ℹ) tests (\d+)/m.exec(out)?.[1])).toBeGreaterThan(0);
  });
});
