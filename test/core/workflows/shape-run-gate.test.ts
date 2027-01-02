// The gate with this repo's agents, teams and rules: may the usual owner of each
// default shape give each of its agent steps its task? It asks the check that
// the engine asks, for every step, also those a whole run does not visit.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { GitWorkspaceGateway } from "../../../src/adapters/out/git/git-workspace.gateway.ts";
import { EventBus } from "../../../src/adapters/out/memory/event-bus.ts";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { systemIds } from "../../../src/adapters/out/system/ids.ts";
import { CheckTaskCreationQuery } from "../../../src/core/engine/check-task-creation/check-task-creation.query.ts";
import { runEngineModule } from "../../../src/main/run-engine.module.ts";
import { systemClock } from "../../clock.ts";
import { AGENTS } from "../../definitions.ts";
import { prolog } from "../../prolog.ts";
import { fsProject } from "../../support/agents.ts";
import { seedTask } from "../../support/seed-task.ts";
import { withTasks } from "../../support/tasks.ts";

const repo = resolve(import.meta.dirname, "../../..");
const defaults = join(repo, "src/features/workflows/defaults");

/** Who runs each shape: the lead of the team whose workflow it was. */
const OWNERS: Record<string, string> = {
  "bug-hunt": "bughunt-lead",
  "bug-hunt-package": "bughunt-lead",
  "dev-change": "lead",
  "eval-investigate": "eval-lead",
  "eval-review": "eval-lead",
  "onboard-repo": "onboarding-lead",
  "quick-change": "lead",
  "server-health": "ops",
  "step-build": "lead",
  "step-debug": "lead",
  "step-research": "lead",
  "step-review": "lead",
  "step-scout": "lead",
  "step-spec": "lead",
  "step-ui-check": "lead",
  "verify-change": "lead",
};

type Node = { id: string; kind: string; agent?: string };

const steps = (shape: string): Node[] =>
  (
    JSON.parse(readFileSync(join(defaults, `${shape}.json`), "utf8")) as {
      shape: { nodes: Node[] };
    }
  ).shape.nodes;

it("allows every agent step of every default shape to its owner", {
  timeout: 300_000,
}, async () => {
  expect(
    readdirSync(defaults)
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -5))
      .sort(),
  ).toEqual(Object.keys(OWNERS).sort());

  const root = mkdtempSync(join(tmpdir(), "shape-gate-"));
  const store = new SqliteDatabase(":memory:");
  onTestFinished(() => {
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  const agentsDir = AGENTS;
  const { gate } = await prolog(agentsDir);
  const built = withTasks({
    store,
    project: fsProject(agentsDir, [], join(root, "memory")),
    gate,
    events: new EventBus(),
    workspace: new GitWorkspaceGateway(),
    clock: systemClock,
    ids: systemIds,
  });
  const engine = runEngineModule({
    tasks: built.tasks,
    agents: built.agents,
    checkApprovalGrant: built.approvals.checkGrant,
    store,
    gate,
    reach: { mayWorkIn: () => false },
  });
  const check = (owner: string, to: string) => {
    const task = seedTask(store.tasks, {
      agent: owner,
      requestedBy: "human",
      input: "go",
    }).id;
    return engine.checkTaskCreation.execute(
      new CheckTaskCreationQuery(owner, task, to, "A step of a workflow."),
    );
  };

  const table: string[] = [];
  for (const [shape, owner] of Object.entries(OWNERS)) {
    for (const { id, agent } of steps(shape)) {
      if (!agent || agent === "$owner") continue;
      const { decision, rule } = (await check(owner, agent)) as {
        decision: string;
        rule?: string;
      };
      table.push(
        `${shape} | ${owner} | ${id} | ${agent} | ${decision} ${rule}`,
      );
    }
  }
  console.log(table.join("\n"));

  expect(table.length).toBeGreaterThan(30);
  expect(table.filter((row) => !row.includes("| allow "))).toEqual([]);
  // The check can refuse: a step's agent has no right to delegate.
  expect((await check("reviewer", "builder")).decision).toBe("deny");
});
