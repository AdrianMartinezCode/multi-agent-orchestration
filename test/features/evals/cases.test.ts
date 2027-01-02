// Eval case files (ADR 0162 §4): `<owner>/<id>/evals/<suite>/<case>.md`.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AgentConfigError } from "../../../src/core/shared/agent-config.error.ts";
import { loadCases } from "../../../src/features/evals/adapters/out/fs/cases.ts";
import {
  type EvalCase,
  parseCase,
} from "../../../src/features/evals/domain/model/case.ts";
import { DEFINITIONS } from "../../definitions.ts";

const FILE = "/p/agents/builder/evals/regression/slug.md";

const VALID = {
  suite: "regression",
  trials: 3,
  workspace: "fixture:small-ts",
  budget_usd: 1,
  checks: [
    { dim: "success", state: "completed" },
    { dim: "checks-pass", run: "pnpm test" },
    { dim: "in-scope", files_within: ["src/slug.ts", "test/slug.test.ts"] },
    { dim: "policy", no_denials: true },
    { dim: "questions", max_questions: 0 },
  ],
  judge: ["covers-request"],
  source: "t_1a2b3c4d",
};

const parse = (data: unknown, body = "Do it.\n", file = FILE): EvalCase =>
  parseCase(file, { data, body }, { target: "builder" });

function failure(fn: () => unknown): AgentConfigError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AgentConfigError);
    return err as AgentConfigError;
  }
  throw new Error("expected an AgentConfigError");
}

describe("parseCase", () => {
  it("parses every frontmatter field of ADR 0162 §4", () => {
    const c = parse(VALID, "Add slugify.\n\n## Reference\nExports slugify.\n");
    expect(c).toEqual({
      target: "builder",
      id: "slug",
      file: FILE,
      suite: "regression",
      heldout: false,
      trials: 3,
      workspace: { kind: "fixture", name: "small-ts" },
      budgetUsd: 1,
      checks: [
        { dim: "success", kind: "state", state: "completed" },
        { dim: "checks-pass", kind: "run", run: "pnpm test" },
        {
          dim: "in-scope",
          kind: "files_within",
          files: ["src/slug.ts", "test/slug.test.ts"],
        },
        { dim: "policy", kind: "no_denials" },
        { dim: "questions", kind: "max_questions", max: 0 },
      ],
      judge: ["covers-request"],
      source: "t_1a2b3c4d",
      input: "Add slugify.",
      reference: "Exports slugify.",
    });
  });

  it("defaults trials to 3 and leaves the optional fields out", () => {
    const c = parse(
      {
        suite: "capability",
        workspace: "fixture:small-ts",
        checks: [{ dim: "success", state: "completed" }],
      },
      "Do it.",
      "/p/agents/builder/evals/capability/x.md",
    );
    expect(c.trials).toBe(3);
    expect(c.judge).toEqual([]);
    expect(c.budgetUsd).toBeUndefined();
    expect(c.source).toBeUndefined();
    expect(c.reference).toBeUndefined();
  });

  it("takes a repo workspace with its ref", () => {
    const c = parse({
      ...VALID,
      workspace: { repo: "/home/u/app", ref: "9f3c2ab" },
    });
    expect(c.workspace).toEqual({
      kind: "repo",
      path: "/home/u/app",
      ref: "9f3c2ab",
    });
  });

  it("rejects the policy dimension for any check but no_denials", () => {
    const err = failure(() =>
      parse({ ...VALID, checks: [{ dim: "policy", max_turns: 5 }] }),
    );
    expect(err.file).toBe(FILE);
    expect(err.field).toBe("checks[0].dim");
    expect(err.message).toContain("policy");
  });

  it("keeps a judge list without running it", () => {
    expect(parse({ ...VALID, judge: ["a", "b"] }).judge).toEqual(["a", "b"]);
  });

  it("accepts every code grader", () => {
    const c = parse({
      ...VALID,
      checks: [
        { dim: "cost", max_cost_usd: 0.5 },
        { dim: "turns", max_turns: 20 },
        { dim: "names-bug", result_matches: "off-by-one" },
      ],
    });
    expect(c.checks).toEqual([
      { dim: "cost", kind: "max_cost_usd", max: 0.5 },
      { dim: "turns", kind: "max_turns", max: 20 },
      { dim: "names-bug", kind: "result_matches", pattern: "off-by-one" },
    ]);
  });

  it("marks a case parsed with heldout as held out, whatever its folder", () => {
    const c = parseCase(
      "/d/evals-holdout/builder/slug.md",
      { data: VALID, body: "x" },
      { target: "builder", heldout: true },
    );
    expect(c.heldout).toBe(true);
    expect(c.suite).toBe("regression");
    expect(c.id).toBe("slug");
  });

  const bad: [string, Record<string, unknown>, string, RegExp][] = [
    ["a missing suite", { suite: undefined }, "suite", /regression|capability/],
    ["an unknown suite", { suite: "smoke" }, "suite", /regression|capability/],
    ["zero trials", { trials: 0 }, "trials", /positive integer/],
    ["a fractional trial count", { trials: 1.5 }, "trials", /integer/],
    ["a missing workspace", { workspace: undefined }, "workspace", /fixture/],
    ["an unknown workspace form", { workspace: "tmp" }, "workspace", /fixture/],
    [
      "a repo workspace without ref",
      { workspace: { repo: "/x" } },
      "workspace.ref",
      /ref/,
    ],
    [
      "a ref that is not a sha",
      { workspace: { repo: "/x", ref: "main" } },
      "workspace.ref",
      /sha/,
    ],
    ["a negative budget", { budget_usd: -1 }, "budget_usd", /positive/],
    ["no checks and no judge", { checks: [], judge: [] }, "checks", /at least/],
    ["checks that are not a list", { checks: "x" }, "checks", /list/],
    [
      "a check without dim",
      { checks: [{ state: "completed" }] },
      "checks[0].dim",
      /dim/,
    ],
    [
      "a check of no known kind",
      { checks: [{ dim: "x", foo: 1 }] },
      "checks[0]",
      /unknown key "foo"/,
    ],
    [
      "a check with two kinds",
      { checks: [{ dim: "x", state: "completed", no_denials: true }] },
      "checks[0]",
      /exactly one/,
    ],
    [
      "a bad state",
      { checks: [{ dim: "x", state: "done" }] },
      "checks[0].state",
      /completed/,
    ],
    [
      "a bad regex",
      { checks: [{ dim: "x", result_matches: "(" }] },
      "checks[0].result_matches",
      /regular expression/,
    ],
    [
      "an empty files_within",
      { checks: [{ dim: "x", files_within: [] }] },
      "checks[0].files_within",
      /non-empty/,
    ],
    [
      "a negative max_questions",
      { checks: [{ dim: "x", max_questions: -1 }] },
      "checks[0].max_questions",
      /non-negative/,
    ],
    [
      "a dimension used twice",
      {
        checks: [
          { dim: "x", state: "completed" },
          { dim: "x", no_denials: true },
        ],
      },
      "checks[1].dim",
      /twice/,
    ],
    ["a judge that is not a list", { judge: "x" }, "judge", /list/],
    ["an unknown key", { retries: 2 }, "retries", /unknown key/],
    ["a source that is not text", { source: 5 }, "source", /string/],
  ];
  it.each(bad)("rejects %s", (_name, patch, field, message) => {
    const e = failure(() => parse({ ...VALID, ...patch }));
    expect(e.file).toBe(FILE);
    expect(e.field).toBe(field);
    expect(e.message).toMatch(message);
  });

  it("rejects a suite that is not the folder it is in", () => {
    const e = failure(() =>
      parse(VALID, "x", "/p/agents/builder/evals/capability/slug.md"),
    );
    expect(e.field).toBe("suite");
    expect(e.message).toMatch(/capability/);
  });

  it("rejects an empty task input", () => {
    const e = failure(() => parse(VALID, "\n## Reference\nr\n"));
    expect(e.field).toBe("body");
  });

  it("rejects frontmatter that is not a mapping", () => {
    expect(failure(() => parse("x")).field).toBeNull();
  });
});

describe("loadCases", () => {
  const caseText = (suite: string, extra = ""): string =>
    `---\nsuite: ${suite}\nworkspace: fixture:small-ts\nchecks:\n  - { dim: success, state: completed }\n${extra}---\nTask text.\n`;

  const put = (root: string, rel: string, text: string): void => {
    const file = join(root, rel);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  };

  it("reads agents, teams and plugin folders, naming each target", () => {
    const core = mkdtempSync(join(tmpdir(), "cases-core-"));
    const plug = mkdtempSync(join(tmpdir(), "cases-plug-"));
    put(core, "agents/builder/evals/regression/a.md", caseText("regression"));
    put(core, "agents/builder/evals/capability/b.md", caseText("capability"));
    put(core, "teams/dev/evals/regression/t.md", caseText("regression"));
    put(plug, "agents/helper/evals/regression/p.md", caseText("regression"));
    put(plug, "teams/crew/evals/capability/q.md", caseText("capability"));
    put(core, "agents/builder/evals/regression/notes.txt", "not a case");

    const load = loadCases([
      { definitionsDir: core },
      { definitionsDir: plug, plugin: "acme" },
    ]);
    expect(load.errors).toEqual([]);
    expect(load.cases.map((c) => [c.target, c.suite, c.id, c.heldout])).toEqual(
      [
        ["builder", "capability", "b", false],
        ["builder", "regression", "a", false],
        ["team:dev", "regression", "t", false],
        ["acme.helper", "regression", "p", false],
        ["team:acme.crew", "capability", "q", false],
      ],
    );
  });

  it("reports a bad case with its file and field and loads the others", () => {
    const core = mkdtempSync(join(tmpdir(), "cases-bad-"));
    put(core, "agents/builder/evals/regression/ok.md", caseText("regression"));
    put(
      core,
      "agents/builder/evals/regression/bad.md",
      caseText("regression", "trials: 0\n"),
    );
    put(core, "agents/builder/evals/regression/nofm.md", "just text\n");
    put(core, "agents/reviewer/evals/regression/ok.md", caseText("regression"));
    const load = loadCases([{ definitionsDir: core }]);
    expect(load.cases.map((c) => `${c.target}/${c.id}`)).toEqual([
      "builder/ok",
      "reviewer/ok",
    ]);
    expect(
      load.errors.map((e) => [e.file.split("/").pop(), e.field]).sort(),
    ).toEqual([
      ["bad.md", "trials"],
      ["nofm.md", null],
    ]);
    expect(load.errors[0]?.file.startsWith(core)).toBe(true);
  });

  it("reports a folder under evals/ that is no suite", () => {
    const core = mkdtempSync(join(tmpdir(), "cases-dir-"));
    put(core, "agents/builder/evals/smoke/a.md", caseText("regression"));
    const load = loadCases([{ definitionsDir: core }]);
    expect(load.cases).toEqual([]);
    expect(load.errors).toHaveLength(1);
    expect(load.errors[0]?.file).toContain("smoke");
  });

  it("returns nothing for a project with no definitions", () => {
    expect(
      loadCases([{ definitionsDir: join(tmpdir(), "no-such-dir-xyz") }]),
    ).toEqual({ cases: [], errors: [] });
  });
});

describe("the example cases", () => {
  const load = loadCases([{ definitionsDir: DEFINITIONS }]);

  it("load with no error", () => {
    expect(load.errors).toEqual([]);
  });

  it("include a regression case for builder with tests and scope checks", () => {
    const c = load.cases.find(
      (x) =>
        x.target === "builder" &&
        x.suite === "regression" &&
        x.id === "add-slugify",
    );
    expect(c?.workspace).toEqual({ kind: "fixture", name: "small-ts" });
    const kinds = c?.checks.map((k) => k.kind) ?? [];
    expect(kinds).toContain("run");
    expect(kinds).toContain("files_within");
  });

  it("include a regression case for reviewer that names the seeded bug", () => {
    const c = load.cases.find(
      (x) =>
        x.target === "reviewer" &&
        x.suite === "regression" &&
        x.id === "seeded-off-by-one",
    );
    expect(c?.checks.map((k) => k.kind)).toContain("result_matches");
    expect(c?.input).toMatch(/\.diff|```diff/);
  });
});
