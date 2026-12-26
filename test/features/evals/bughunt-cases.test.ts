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

  it("check three result patterns for stockroom", () => {
    expect(matches("stockroom")).toHaveLength(3);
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
