// Who is offered the `workflow` tool by the server, without `--workflow-tool`,
// over this repo's agents and rules.
import { readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { workflowAudience } from "../../../src/main/stack-services.ts";
import { AGENTS } from "../../definitions.ts";
import { prolog } from "../../prolog.ts";
import { fsProject, projectDeps } from "../../support/agents.ts";

const agentsDir = AGENTS;
const { agents } = projectDeps(fsProject(agentsDir));
const ids = readdirSync(agentsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const shownTo = (named?: readonly string[]) => {
  const audience = workflowAudience(
    named,
    agents,
    prolog(agentsDir).reachReader,
  );
  return ids.filter((id) => audience("workflow", id));
};

it("offers it, without the option, to those who hand on work or have a shape recommended", () => {
  expect(shownTo()).toEqual([
    "architect",
    "bughunt-lead",
    "eval-lead",
    "feedback",
    "lead",
    "ml-planner",
    "onboard-researcher",
    "onboarding-lead",
    "ops",
    "planner",
    "ui-lead",
  ]);
});

it("is narrowed by the option, to nobody when it names nobody", () => {
  expect(shownTo([])).toEqual([]);
  expect(shownTo(["lead", "builder"])).toEqual(["lead"]);
});

it("is about one tool", () => {
  const audience = workflowAudience(undefined, agents, {
    handsTasks: () => true,
  });
  expect(audience("read_workflow", "lead")).toBe(false);
});
