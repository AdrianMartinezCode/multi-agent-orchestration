// The evals team's files (ADR 0162 §6, E4 piece 3): agents, team, profile, and
// the real gate over the designer's edit rule.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadTeams } from "../../../src/adapters/out/definitions/teams.ts";
import type { AgentSpec } from "../../../src/core/agent/domain/model/agent-spec.ts";
import type { GateInput } from "../../../src/core/gate/domain/model/gate-input.ts";
import { loadProfiles } from "../../../src/features/evals/adapters/out/fs/profiles.ts";
import { profileErrors } from "../../../src/features/evals/domain/model/scorecard-targets.ts";
import { AGENTS, DEFINITIONS } from "../../definitions.ts";
import { prolog } from "../../prolog.ts";
import { loadSpecs } from "../../support/definitions.ts";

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

  it("gives the lead the eval-review and eval-investigate workflows", () => {
    expect(names(spec("eval-lead").workflows)).toEqual([
      "eval-review",
      "eval-investigate",
    ]);
  });

  it("gives each its skills", () => {
    expect(names(spec("eval-lead").skills)).toEqual([
      "proposal-writing",
      "error-analysis-review",
      "shared:running-workflows",
      "shared:reporting-behaviour",
    ]);
    expect(names(spec("eval-designer").skills)).toEqual([
      "failure-taxonomy",
      "case-writing",
      "shared:reporting-behaviour",
    ]);
    expect(names(spec("eval-auditor").skills)).toEqual([
      "eval-audit",
      "shared:reporting-behaviour",
    ]);
  });

  it("lets only eval-lead hand eval-judge a task", () => {
    expect(spec("eval-judge").acceptsTasksFrom).toEqual(["eval-lead"]);
  });
});

// ADR 0173: every agent but the judge lists the shared skill and tells itself to
// call report_behaviour in its finish step; the judge never reports.
describe("the reporting skill (ADR 0173)", () => {
  const SKILL = "shared:reporting-behaviour";
  const names = (list: unknown) =>
    (list as { name: string }[]).map((x) => x.name);
  const ids = readdirSync(AGENTS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((id) => existsSync(join(AGENTS, id, "agent.md")));
  const text = (id: string) =>
    readFileSync(join(AGENTS, id, "agent.md"), "utf8");

  it("covers every agent folder", () => {
    expect(ids).toContain("builder");
    expect(ids).toContain("eval-judge");
    expect(ids.length).toBe(specs.length);
  });

  // The labeller is denied report_behaviour, so it is not told to call it.
  const SILENT = ["eval-judge", "eval-labeller"];

  it("is listed by every agent except eval-judge and eval-labeller, which is told to call report_behaviour", () => {
    for (const id of ids.filter((x) => !SILENT.includes(x))) {
      expect(names(spec(id).skills), id).toContain(SKILL);
      expect(text(id), id).toContain("report_behaviour");
      expect(text(id), id).toContain(
        "If something in this task looked wrong (see shared:reporting-behaviour), call report_behaviour before you end.",
      );
    }
  });

  it("leaves eval-judge and eval-labeller without the skill and without report_behaviour", () => {
    for (const id of SILENT) {
      expect(names(spec(id).skills ?? []), id).not.toContain(SKILL);
      expect(text(id), id).not.toContain("report_behaviour");
      expect(text(id), id).not.toContain("reporting-behaviour");
    }
  });

  it("has the shared skill file with the five kinds and the three-report cap", () => {
    const body = readFileSync(
      join(DEFINITIONS, "shared", "skills", "reporting-behaviour", "SKILL.md"),
      "utf8",
    );
    expect(body).toMatch(/^---\nname: reporting-behaviour\n/);
    for (const kind of [
      "bug",
      "bad-decision",
      "suspicious",
      "regression",
      "other",
    ]) {
      expect(body).toContain(`\`${kind}\``);
    }
    expect(body).toMatch(/3 reports/);
    expect(body).toContain("give_feedback");
    expect(body).toMatch(/eval-trial|trial/i);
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
      workflowNames: ["eval-review", "eval-investigate"],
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
    "agentbus/agents/builder/evals/regression/x.md",
    "agentbus/teams/dev/evals/capability/x.md",
    "agentbus/evals/rubrics/x.md",
  ])("allows an edit of %s", async (path) => {
    const r = await gate.decide(edit(path));
    expect(r.decision).toBe("allow");
  });

  it.each([
    "agents/builder/evals/regression/x.md",
    "teams/dev/evals/capability/x.md",
    "evals/rubrics/x.md",
    "src/x.ts",
    "agentbus/agents/builder/agent.md",
    "agentbus/agents/builder/rules/x.pl",
    "agentbus/rules/core/gate.pl",
    "agentbus/teams/dev/team.md",
    "agentbus/x.md",
  ])("denies an edit of %s", async (path) => {
    const r = await gate.decide(edit(path));
    expect(r).toMatchObject({
      decision: "deny",
      rule: "eval-designer:eval_paths_only",
    });
  });

  it("denies a read of a held-out case", async () => {
    const r = await gate.decide(
      as({
        kind: "tool",
        tool: "Read",
        input: {
          file_path: `${WORKDIR}/agentbus/agents/builder/evals/evals-holdout/x.md`,
        },
      }),
    );
    expect(r).toMatchObject({ decision: "deny", rule: "eval_holdout/1" });
  });
});
