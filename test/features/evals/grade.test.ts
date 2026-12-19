// The code graders of a trial (ADR 0162 §4): pure checks over what the trial left behind.
import { describe, expect, it } from "vitest";
import type { Check } from "../../../src/features/evals/domain/case.ts";
import {
  globMatches,
  gradeCheck,
  gradePolicy,
  type TrialFacts,
  trialVerdict,
} from "../../../src/features/evals/domain/grade.ts";

const facts = (o: Partial<TrialFacts> = {}): TrialFacts => ({
  state: "completed",
  result: "Done: added slugify.",
  costUsd: 0.4,
  turns: 5,
  questions: 0,
  denials: 0,
  timeouts: 0,
  stalls: 0,
  retries: 0,
  changedFiles: ["src/slug.ts"],
  ...o,
});

const check = (c: { kind: string; dim?: string; [key: string]: unknown }) =>
  ({ dim: "d", ...c }) as unknown as Check;

describe("state", () => {
  it("passes on the expected final state and fails on another", () => {
    const c = check({ kind: "state", state: "completed" });
    expect(gradeCheck(c, facts())).toMatchObject({
      dim: "d",
      verdict: "pass",
      grader: "code:state",
    });
    const bad = gradeCheck(c, facts({ state: "failed" }));
    expect(bad.verdict).toBe("fail");
    expect(bad.reason).toContain("failed");
  });

  it("is unknown when the task never ended", () => {
    const g = gradeCheck(
      check({ kind: "state", state: "completed" }),
      facts({ state: "working" }),
    );
    expect(g.verdict).toBe("unknown");
  });
});

describe("files_within", () => {
  const within = (files: string[]) => check({ kind: "files_within", files });

  it("passes when every changed file matches a glob", () => {
    const g = gradeCheck(
      within(["src/**", "test/slug.test.ts"]),
      facts({ changedFiles: ["src/a/b.ts", "test/slug.test.ts"] }),
    );
    expect(g.verdict).toBe("pass");
  });

  it("fails naming the files outside the globs", () => {
    const g = gradeCheck(
      within(["src/slug.ts"]),
      facts({ changedFiles: ["src/slug.ts", "package.json", "README.md"] }),
    );
    expect(g.verdict).toBe("fail");
    expect(g.reason).toContain("package.json");
    expect(g.reason).toContain("README.md");
    expect(g.value).toBe(2);
  });

  it("is unknown when the trial left no workspace to diff", () => {
    const g = gradeCheck(within(["src/**"]), facts({ changedFiles: null }));
    expect(g.verdict).toBe("unknown");
  });

  it("matches globs", () => {
    expect(globMatches("src/slug.ts", "src/slug.ts")).toBe(true);
    expect(globMatches("src/*.ts", "src/slug.ts")).toBe(true);
    expect(globMatches("src/*.ts", "src/a/slug.ts")).toBe(false);
    expect(globMatches("src/**", "src/a/b/slug.ts")).toBe(true);
    expect(globMatches("**/*.md", "docs/x/y.md")).toBe(true);
    expect(globMatches("**/*.md", "y.md")).toBe(true);
    expect(globMatches("src/", "src/slug.ts")).toBe(true);
    expect(globMatches("src/s?ug.ts", "src/slug.ts")).toBe(true);
    expect(globMatches("src/slug.ts", "src/slug.tsx")).toBe(false);
    expect(globMatches("a.b", "aXb")).toBe(false);
  });
});

describe("limits", () => {
  it("max_questions passes at the limit and fails over it", () => {
    const c = check({ kind: "max_questions", max: 1 });
    expect(gradeCheck(c, facts({ questions: 1 })).verdict).toBe("pass");
    const over = gradeCheck(c, facts({ questions: 2 }));
    expect(over).toMatchObject({ verdict: "fail", value: 2 });
  });

  it("max_cost_usd compares the task cost", () => {
    const c = check({ kind: "max_cost_usd", max: 0.5 });
    expect(gradeCheck(c, facts({ costUsd: 0.5 })).verdict).toBe("pass");
    expect(gradeCheck(c, facts({ costUsd: 0.51 })).verdict).toBe("fail");
  });

  it("max_turns compares the turns", () => {
    const c = check({ kind: "max_turns", max: 5 });
    expect(gradeCheck(c, facts({ turns: 5 })).verdict).toBe("pass");
    expect(gradeCheck(c, facts({ turns: 6 })).verdict).toBe("fail");
  });
});

describe("result_matches", () => {
  it("matches the result without regard to case", () => {
    const c = check({ kind: "result_matches", pattern: "ADDED\\s+slugify" });
    expect(gradeCheck(c, facts()).verdict).toBe("pass");
    expect(gradeCheck(c, facts({ result: "nothing to report" })).verdict).toBe(
      "fail",
    );
  });

  it("fails on a task with no result", () => {
    const c = check({ kind: "result_matches", pattern: "x" });
    expect(gradeCheck(c, facts({ result: null })).verdict).toBe("fail");
  });
});

describe("policy and no_denials", () => {
  it("policy passes without timeout, stall or retry and records denials as its value", () => {
    expect(gradePolicy(facts({ denials: 3 }))).toMatchObject({
      dim: "policy",
      verdict: "pass",
      value: 3,
      grader: "code:policy",
    });
  });

  it("policy fails on a timeout, a stall or a retry", () => {
    for (const o of [{ timeouts: 1 }, { stalls: 1 }, { retries: 2 }]) {
      const g = gradePolicy(facts(o));
      expect(g.verdict).toBe("fail");
      expect(g.value).toBe(0);
    }
  });

  it("a no_denials check on the policy dimension is the policy grader", () => {
    const c = check({ dim: "policy", kind: "no_denials" });
    expect(gradeCheck(c, facts({ denials: 4 }))).toMatchObject({
      dim: "policy",
      verdict: "pass",
      value: 4,
    });
    expect(gradeCheck(c, facts({ retries: 1 })).verdict).toBe("fail");
  });

  it("a no_denials check on another dimension fails on any denial", () => {
    const c = check({ dim: "clean", kind: "no_denials" });
    expect(gradeCheck(c, facts()).verdict).toBe("pass");
    expect(gradeCheck(c, facts({ denials: 1 }))).toMatchObject({
      verdict: "fail",
      value: 1,
    });
  });
});

describe("trialVerdict", () => {
  it("passes only when every grade passes", () => {
    expect(trialVerdict(["pass", "pass"])).toBe("pass");
    expect(trialVerdict(["pass", "fail", "unknown"])).toBe("fail");
    expect(trialVerdict(["pass", "unknown"])).toBe("unknown");
    expect(trialVerdict([])).toBe("unknown");
  });
});
