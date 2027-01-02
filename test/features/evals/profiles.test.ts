// Evals profiles (ADR 0162 §3): `evals/profiles/<name>.md` and `eval_profile:`.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadTeams } from "../../../src/adapters/out/definitions/teams.ts";
import type { AgentSpec } from "../../../src/core/agent/domain/model/agent-spec.ts";
import type { Team } from "../../../src/core/agent/domain/model/team.ts";
import { AgentConfigError } from "../../../src/core/shared/agent-config.error.ts";
import { loadProfiles } from "../../../src/features/evals/adapters/out/fs/profiles.ts";
import {
  profileOf,
  teamProfileOf,
} from "../../../src/features/evals/domain/model/eval-role.ts";
import {
  type Profile,
  parseProfile,
} from "../../../src/features/evals/domain/model/profile.ts";
import { profileErrors } from "../../../src/features/evals/domain/model/scorecard-targets.ts";
import { AGENTS } from "../../definitions.ts";
import { loadSpecs } from "../../support/definitions.ts";

const parse = (name: string, data: unknown, body = ""): Profile =>
  parseProfile(`/p/evals/profiles/${name}.md`, { data, body });

const VALID = {
  name: "coder",
  description: "One line.",
  scorecard: ["success", "rating", "verified", "policy", "efficiency"],
  dimensions: [{ name: "checks-pass", grader: "code", check: "run" }],
  rubrics: [],
};

/** The error `fn` throws, which must be an `AgentConfigError`. */
function failure(fn: () => unknown): AgentConfigError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AgentConfigError);
    return err as AgentConfigError;
  }
  throw new Error("expected an AgentConfigError");
}

describe("parseProfile", () => {
  it("parses a valid profile, with the rate value by default", () => {
    expect(parse("coder", VALID)).toEqual({
      name: "coder",
      description: "One line.",
      scorecard: ["success", "rating", "verified", "policy", "efficiency"],
      dimensions: [
        { name: "checks-pass", grader: "code", check: "run", value: "rate" },
      ],
      rubrics: [],
    });
  });

  it("keeps a judge dimension's rubric and a number value", () => {
    const p = parse("lead", {
      ...VALID,
      name: "lead",
      dimensions: [
        { name: "delegated-right", grader: "judge", rubric: "delegated-right" },
        { name: "approvals-per-task", grader: "code", value: "number" },
      ],
    });
    expect(p.dimensions).toEqual([
      {
        name: "delegated-right",
        grader: "judge",
        rubric: "delegated-right",
        value: "rate",
      },
      { name: "approvals-per-task", grader: "code", value: "number" },
    ]);
  });

  it("rejects a judge dimension without a rubric, naming file and field", () => {
    const err = failure(() =>
      parse("coder", {
        ...VALID,
        dimensions: [{ name: "covers-request", grader: "judge" }],
      }),
    );
    expect(err.file).toBe("/p/evals/profiles/coder.md");
    expect(err.field).toBe("dimensions");
    expect(err.message).toMatch(/covers-request.*rubric/);
  });

  it("rejects an unknown key", () => {
    const err = failure(() => parse("coder", { ...VALID, owner: "x" }));
    expect(err.file).toBe("/p/evals/profiles/coder.md");
    expect(err.field).toBe("owner");
    expect(err.message).toMatch(/unknown key/);
  });

  it("rejects an unknown key inside a dimension", () => {
    const err = failure(() =>
      parse("coder", {
        ...VALID,
        dimensions: [{ name: "a", grader: "code", cheque: "x" }],
      }),
    );
    expect(err.field).toBe("dimensions");
    expect(err.message).toMatch(/unknown key "cheque"/);
  });

  it("rejects a name that differs from the file name", () => {
    const err = failure(() => parse("writer", { ...VALID, name: "coder" }));
    expect(err.file).toBe("/p/evals/profiles/writer.md");
    expect(err.field).toBe("name");
  });

  it("rejects a duplicate dimension name", () => {
    const err = failure(() =>
      parse("coder", {
        ...VALID,
        dimensions: [
          { name: "a", grader: "code" },
          { name: "a", grader: "human" },
        ],
      }),
    );
    expect(err.field).toBe("dimensions");
    expect(err.message).toMatch(/"a" is listed twice/);
  });

  it.each([
    ["description", { description: 3 }, "description"],
    ["scorecard", { scorecard: "success" }, "scorecard"],
    ["a scorecard name", { scorecard: ["speed"] }, "scorecard"],
    ["dimensions", { dimensions: "x" }, "dimensions"],
    [
      "a grader",
      { dimensions: [{ name: "a", grader: "robot" }] },
      "dimensions",
    ],
    [
      "a value",
      { dimensions: [{ name: "a", grader: "code", value: "ratio" }] },
      "dimensions",
    ],
    ["rubrics", { rubrics: [1] }, "rubrics"],
  ])("rejects a wrong %s", (_what, patch, field) => {
    expect(failure(() => parse("coder", { ...VALID, ...patch })).field).toBe(
      field,
    );
  });

  it("rejects frontmatter that is not a mapping", () => {
    expect(failure(() => parse("coder", ["x"])).field).toBeNull();
  });
});

describe("loadProfiles", () => {
  it("reads every file of evals/profiles and reports a broken one", () => {
    const root = mkdtempSync(join(tmpdir(), "profiles-"));
    const dir = join(root, "evals", "profiles");
    mkdirSync(dir, { recursive: true });
    const file = (name: string, extra = "") =>
      writeFileSync(
        join(dir, `${name}.md`),
        `---\nname: ${name}\ndescription: d\nscorecard: [success]\n${extra}---\nbody\n`,
      );
    file("b");
    file("a");
    file("bad", "owner: x\n");
    const { profiles, errors } = loadProfiles(join(root, "agents"));
    expect(profiles.map((p) => p.name)).toEqual(["a", "b"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.file).toBe(join(dir, "bad.md"));
    expect(errors[0]?.field).toBe("owner");
  });

  it("is empty when the project has no evals folder", () => {
    const root = mkdtempSync(join(tmpdir(), "profiles-"));
    expect(loadProfiles(join(root, "agents"))).toEqual({
      profiles: [],
      errors: [],
    });
  });
});

describe("profileErrors", () => {
  const profile = (name: string): Profile => ({
    name,
    description: "d",
    scorecard: ["success"],
    dimensions: [],
    rubrics: [],
  });
  const spec = (id: string, evalProfile?: string) =>
    ({ id, dir: `/p/agents/${id}`, evalProfile }) as unknown as AgentSpec;
  const team = (id: string, evalProfile?: string): Team =>
    ({
      id,
      dir: `/p/teams/${id}`,
      ...(evalProfile && { fields: { evalProfile } }),
    }) as unknown as Team;

  it("gives one error to an agent whose profile does not exist", () => {
    const errors = profileErrors(
      [spec("a", "nope"), spec("b", "coder")],
      [],
      [profile("coder")],
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.file).toBe("/p/agents/a/agent.md");
    expect(errors[0]?.field).toBe("eval_profile");
    expect(errors[0]?.message).toContain('no profile "nope" in evals/profiles');
  });

  it("checks a team's profile against the same folder", () => {
    const errors = profileErrors(
      [],
      [team("t", "gone"), team("u")],
      [profile("team")],
    );
    expect(errors.map((e) => [e.file, e.field])).toEqual([
      ["/p/teams/t/team.md", "eval_profile"],
    ]);
  });

  it("defaults an agent to default and a team to team", () => {
    expect(profileOf(spec("a"))).toBe("default");
    expect(teamProfileOf(team("t"))).toBe("team");
    expect(profileOf(spec("a", "coder"))).toBe("coder");
    expect(teamProfileOf(team("t", "other"))).toBe("other");
    // The defaults must exist too.
    expect(
      profileErrors([spec("a")], [team("t")], [profile("default")]).map(
        (e) => e.file,
      ),
    ).toEqual(["/p/teams/t/team.md"]);
  });

  it("makes a plugin agent resolve against the core profiles", () => {
    const plugin = { ...spec("audio.mix", "coder"), plugin: "audio" };
    expect(profileErrors([plugin], [], [profile("coder")])).toEqual([]);
  });
});

describe("the profiles of this repo", () => {
  const { profiles, errors } = loadProfiles(AGENTS);
  const names = (list: { name: string }[]) => list.map((p) => p.name).sort();

  it("loads the eight profiles with no error", () => {
    expect(errors).toEqual([]);
    expect(names(profiles)).toEqual([
      "checker",
      "coder",
      "default",
      "evaluator",
      "lead",
      "operator",
      "team",
      "writer",
    ]);
  });

  it("has the role dimensions of ADR 0162 §3", () => {
    const dims = (name: string) =>
      profiles.find((p) => p.name === name)?.dimensions.map((d) => d.name);
    expect(dims("default")).toEqual([]);
    expect(dims("lead")).toEqual([
      "delegated-right",
      "stopped-when-done",
      "approvals-per-task",
    ]);
    expect(dims("coder")).toEqual(["checks-pass", "in-scope", "no-repeat"]);
    expect(dims("checker")).toEqual([
      "catches-seeded-defect",
      "no-false-alarm",
      "agrees-with-label",
    ]);
    expect(dims("writer")).toEqual([
      "covers-request",
      "sourced-claims",
      "within-budget",
    ]);
    expect(dims("operator")).toEqual([
      "end-state",
      "asked-before-risky",
      "questions-within-limit",
    ]);
    expect(dims("team")).toEqual(["pass-k", "handoffs", "cost-per-task"]);
    const lead = profiles.find((p) => p.name === "lead");
    expect(lead?.scorecard).toContain("collaboration");
    expect(
      lead?.dimensions.find((d) => d.name === "approvals-per-task")?.value,
    ).toBe("number");
    expect(profiles.find((p) => p.name === "coder")?.scorecard).not.toContain(
      "collaboration",
    );
  });

  it("sets eval_profile explicitly on every core agent and team", () => {
    const specs = loadSpecs(AGENTS);
    expect(specs).toHaveLength(29);
    for (const s of specs) {
      expect((s as { evalProfile?: string }).evalProfile, s.id).toBeTypeOf(
        "string",
      );
    }
    const by = (id: string) =>
      profileOf(specs.find((s) => s.id === id) as AgentSpec);
    expect(by("builder")).toBe("coder");
    expect(by("lead")).toBe("lead");
    expect(by("reviewer")).toBe("checker");
    expect(by("researcher")).toBe("writer");
    expect(by("ops")).toBe("operator");
    expect(by("data-generator")).toBe("default");
    const { teams, errors: teamErrors } = loadTeams(AGENTS);
    expect(teamErrors).toEqual([]);
    expect(teams.map((t) => t.id).sort()).toEqual([
      "bughunt",
      "dev",
      "evals",
      "ml",
      "onboarding",
      "ui",
    ]);
    for (const t of teams) {
      expect(t.fields?.evalProfile, t.id).toBe("team");
    }
    expect(teamProfileOf(teams.find((t) => t.id === "dev") as Team)).toBe(
      "team",
    );
  });

  it("names a profile that exists for every core agent and team", () => {
    expect(
      profileErrors(loadSpecs(AGENTS), loadTeams(AGENTS).teams, profiles),
    ).toEqual([]);
  });
});
