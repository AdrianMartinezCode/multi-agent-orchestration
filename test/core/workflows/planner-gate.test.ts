// What the planner may do with the `workflow` tool, in the real gate over this
// repo's agents: it draws and stores a graph, and never runs one
// (docs/plan/workflow-graphs/w7-cutover.md, decision 8).
import { expect, it } from "vitest";
import type { FeatureAction } from "../../../src/features/types.ts";
import { AGENTS } from "../../definitions.ts";
import { prolog } from "../../prolog.ts";
import { fsProject } from "../../support/agents.ts";

const agentsDir = AGENTS;
const { gate } = prolog(agentsDir);
const spec = fsProject(agentsDir).agents.find("planner") ?? undefined;

const decide = (op: string, reach = "read") => {
  const action = { kind: "workflow", op, reach, call: { action: op } };
  return gate.decide({
    agent: "planner",
    action: action as unknown as FeatureAction,
    ...(spec && { spec }),
  });
};

it.each(["list", "get", "check", "status", "help"])(
  "lets the planner %s",
  async (op) => {
    expect((await decide(op)).decision).toBe("allow");
  },
);

it("lets the planner define an ephemeral shape", async () => {
  expect((await decide("define", "ephemeral")).decision).toBe("allow");
});

it.each(["start", "revise", "cancel", "persist", "decide"])(
  "refuses the planner a %s",
  async (op) => {
    expect(await decide(op, "project")).toMatchObject({
      decision: "deny",
      rule: "planner:planner_draws_only",
    });
  },
);
