// The onboard-repo workflow (ADR 0165): a fixed sequence the onboarding lead
// follows, every step handed to an agent that resolves.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadTeams } from "../src/adapters/definitions/teams.ts";
import { loadWorkflow } from "../src/adapters/definitions/workflows.ts";
import { renderRouter } from "../src/core/domain/workflows/router.ts";

const ROOT = join(import.meta.dirname, "..");
const AGENTS = join(ROOT, "agents");
const DIR = join(ROOT, "workflows", "onboard-repo");

const STEPS = [
  ["explore", "scout"],
  ["research", "onboard-researcher"],
  ["advocate", "advocate"],
  ["propose", "onboarding-lead"],
  ["build", "onboarding-lead"],
  ["review", "onboarding-lead"],
  ["land", "onboarding-lead"],
  ["evaluate", "onboarding-lead"],
] as const;

describe("workflows/onboard-repo", () => {
  const wf = loadWorkflow(DIR, 1, AGENTS);

  it("loads as a sequence", () => {
    expect(wf.name).toBe("onboard-repo");
    expect(wf.kind).toBe("sequence");
  });

  it("has one file per step, each with its agent resolved, in order", () => {
    const files = wf.files
      .filter((f) => f.group === "" && f.order !== undefined)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    // `evaluate` names no agent: the lead sends its tasks to the new plugin's
    // agents, which do not exist before the land (like `finish` in dev-change).
    expect(files.map((f) => [f.name, f.agent])).toEqual(
      STEPS.map(([name, agent]) => [
        name,
        name === "evaluate" ? undefined : agent,
      ]),
    );
  });

  it("chains each step to the next, and the questions stop at the human", () => {
    const byName = new Map(wf.files.map((f) => [f.name, f]));
    STEPS.forEach(([name], i) => {
      const next = STEPS[i + 1]?.[0];
      expect(byName.get(name)?.next, name).toEqual(next ? [next] : []);
    });
    for (const name of ["propose", "review", "land"]) {
      expect(byName.get(name)?.gate, name).toBe("human");
    }
  });

  it("renders a router that lists the steps", () => {
    const router = renderRouter(wf, "onboard-repo");
    for (const [name] of STEPS) expect(router).toContain(`- ${name}.md — `);
  });

  it("is attached to team:onboarding, whose lead can read it", () => {
    const team = loadTeams(AGENTS).teams.find((t) => t.id === "onboarding");
    expect(team?.workflowNames).toContain("onboard-repo");
  });

  it("keeps the three questions of ADR 0161 and the advocate's one pushback", () => {
    const read = (f: string) => readFileSync(join(DIR, f), "utf8");
    expect(read("propose.md")).toMatch(/question 1/i);
    expect(read("review.md")).toMatch(/question 2/i);
    expect(read("land.md")).toMatch(/question 3/i);
    expect(read("advocate.md")).toMatch(/once/i);
    expect(read("evaluate.md")).toMatch(/at most 5/i);
  });

  it("is named by the onboarding lead's prompt", () => {
    const lead = readFileSync(join(AGENTS, "onboarding-lead/agent.md"), "utf8");
    expect(lead).toContain("onboard-repo");
  });
});
