// The evals team's files (ADR 0162 §6, E4 piece 3): agents, team, profile, and
// the real gate over the designer's edit rule.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadSpecs } from "../../../src/adapters/definitions/agents.ts";
import { loadTeams } from "../../../src/adapters/definitions/teams.ts";
import type { AgentSpec } from "../../../src/core/domain/types.ts";
import { loadProfiles } from "../../../src/features/evals/adapters/profiles.ts";
import { profileErrors } from "../../../src/features/evals/app/profiles.ts";
import type { GateInput } from "../../../src/ports/gate.ts";
import { prolog } from "../../prolog.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const AGENTS = join(ROOT, "agents");
const specs = loadSpecs(AGENTS);
const spec = (id: string): AgentSpec & Record<string, unknown> => {
  const s = specs.find((x) => x.id === id);
  if (!s) throw new Error(`no agent ${id}`);
  return s as AgentSpec & Record<string, unknown>;
};

describe("the evals agents", () => {
  it("gives each a runs_evals role and a profile", () => {
    expect(spec("eval-lead")).toMatchObject({
      runsEvals: "lead",
      evalProfile: "evaluator",
      route: "claude-code",
      maxBudgetUsd: 10,
    });
    expect(spec("eval-designer")).toMatchObject({
      runsEvals: "designer",
      evalProfile: "evaluator",
    });
    expect(spec("eval-auditor")).toMatchObject({
      runsEvals: "auditor",
      evalProfile: "checker",
    });
  });

  const names = (list: unknown) =>
    (list as { name: string }[]).map((x) => x.name);

  it("gives the lead the eval-review workflow", () => {
    expect(names(spec("eval-lead").workflows)).toEqual(["eval-review"]);
  });

  it("gives each its skills", () => {
    expect(names(spec("eval-lead").skills)).toEqual([
      "proposal-writing",
      "error-analysis-review",
    ]);
    expect(names(spec("eval-designer").skills)).toEqual([
      "failure-taxonomy",
      "case-writing",
    ]);
    expect(names(spec("eval-auditor").skills)).toEqual(["eval-audit"]);
  });

  it("lets only eval-lead hand eval-judge a task", () => {
    expect(spec("eval-judge").acceptsTasksFrom).toEqual(["eval-lead"]);
  });
});

describe("team evals", () => {
  const { teams, errors } = loadTeams(AGENTS);

  it("loads with its lead, members and workflow", () => {
    expect(errors).toEqual([]);
    const team = teams.find((t) => t.id === "evals");
    expect(team).toMatchObject({
      lead: "eval-lead",
      members: ["eval-lead", "eval-designer", "eval-auditor", "eval-judge"],
      workflowNames: ["eval-review"],
    });
    expect(team?.fields?.evalProfile).toBe("team");
  });

  it("puts the agents in the team", () => {
    expect(spec("eval-lead")).toMatchObject({
      team: "evals",
      teamRole: "lead",
    });
    for (const id of ["eval-designer", "eval-auditor", "eval-judge"]) {
      expect(spec(id), id).toMatchObject({ team: "evals", teamRole: "member" });
    }
  });
});

describe("profile evaluator", () => {
  const { profiles, errors } = loadProfiles(AGENTS);

  it("loads with the evals team's dimensions", () => {
    expect(errors).toEqual([]);
    const p = profiles.find((x) => x.name === "evaluator");
    expect(p?.scorecard).toEqual(["success", "policy", "efficiency"]);
    expect(p?.dimensions.map((d) => d.name)).toEqual([
      "proposals-confirmed",
      "judge-agreement",
      "findings-to-cases",
      "eval-spend-week",
    ]);
  });

  it("is named by every agent and team that uses it", () => {
    expect(profileErrors(specs, loadTeams(AGENTS).teams, profiles)).toEqual([]);
  });
});

describe("the evals designer's edits and held-out cases", () => {
  const { gate } = prolog(AGENTS);
  const WORKDIR = "/home/u/wt/eval-designer";
  const as = (action: GateInput["action"]): GateInput => ({
    agent: "eval-designer",
    spec: spec("eval-designer"),
    action,
    workdir: WORKDIR,
    thread: { id: "task:t_1", hops: 0, turns: 0 },
  });
  const edit = (path: string) =>
    as({
      kind: "tool",
      tool: "Edit",
      input: { file_path: `${WORKDIR}/${path}` },
    });

  it.each([
    "agents/builder/evals/regression/x.md",
    "teams/dev/evals/capability/x.md",
    "evals/rubrics/x.md",
  ])("allows an edit of %s", async (path) => {
    const r = await gate(edit(path));
    expect(r.decision).toBe("allow");
  });

  it.each([
    "src/x.ts",
    "agents/builder/agent.md",
    "agents/builder/rules/x.pl",
    "rules/core/gate.pl",
    "teams/dev/team.md",
  ])("denies an edit of %s", async (path) => {
    const r = await gate(edit(path));
    expect(r).toMatchObject({
      decision: "deny",
      rule: "eval-designer:eval_paths_only",
    });
  });

  it("denies a read of a held-out case", async () => {
    const r = await gate(
      as({
        kind: "tool",
        tool: "Read",
        input: {
          file_path: `${WORKDIR}/agents/builder/evals/evals-holdout/x.md`,
        },
      }),
    );
    expect(r).toMatchObject({ decision: "deny", rule: "eval_holdout/1" });
  });
});
