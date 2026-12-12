// Adaptive workflows (ADR 0120): the plan tools offered to agents that read an
// adaptive workflow, the gate rule `adaptive_workflow/2`, running the tools on
// a run's task, and the plan in the workflows and tasks routes.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { agentToolSpecs, toAction } from "../src/core/app/tools.ts";
import type { AgentSpec } from "../src/core/domain/types.ts";
import {
  type PlanAction,
  runPlanTool,
} from "../src/features/plans/app/tool.ts";
import type { FeatureAction } from "../src/features/types.ts";
import { systemClock } from "./clock.ts";
import { prolog } from "./prolog.ts";

let root: string;
let agentsDir: string;
let store: SqliteStore;

const write = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};

const agent = (id: string, extra = "") =>
  write(
    join(root, "agents", id, "agent.md"),
    `---\nmodel: default\n${extra}---\nPrompt.\n`,
  );

const tmpl = (name: string, extra: string) =>
  write(
    join(root, "workflows", "x", `${name}.md`),
    `---\nname: ${name}\ndescription: Step ${name}\n${extra}---\nDo ${name}.\n`,
  );

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "adaptive-tools-"));
  agentsDir = join(root, "agents");
  store = new SqliteStore(join(root, "agents.db"));
  for (const id of ["lead", "planner", "builder", "reviewer", "ops"]) agent(id);
  write(
    join(root, "teams", "dev", "team.md"),
    "---\nname: Dev\ndescription: Builds\nlead: lead\nmembers: [planner, builder, reviewer]\nworkflows: [x, seq]\n---\nCharter.\n",
  );
  write(
    join(root, "workflows", "x", "WORKFLOW.md"),
    "---\nname: x\ndescription: Adaptive change\nkind: adaptive\nplanner: planner\nmax_steps: 3\napproval: above-size\napprove_above: trivial\n---\nBody.\n",
  );
  tmpl("build", "when: always\nagent: builder\nwrites: true\n");
  tmpl("review", "when: small and up\nagent: reviewer\nchecks: true\n");
  write(
    join(root, "workflows", "seq", "WORKFLOW.md"),
    "---\nname: seq\ndescription: A sequence\n---\nBody.\n",
  );
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const spec = (id: string): AgentSpec =>
  new Agent({ dir: join(agentsDir, id) }).load();

const PLAN = {
  size: "small",
  rationale: "One endpoint and its test.",
  steps: [
    { id: "build", template: "build", title: "Add the endpoint" },
    {
      id: "review",
      template: "review",
      title: "Review it",
      depends_on: ["build"],
      acceptance: ["no findings"],
    },
  ],
};

const call = (
  who: string,
  name: string,
  args: Record<string, unknown>,
  thread: string,
) => {
  const parsed = toAction({ id: "c1", name, args });
  if ("error" in parsed) return `error: ${parsed.error}`;
  return runPlanTool(parsed.action as unknown as PlanAction, {
    store,
    definitions: fsDefinitions(agentsDir),
    spec: spec(who),
    thread,
  });
};

const plan = (op: PlanAction["op"], workflow: string) =>
  ({ kind: "plan", op, workflow, args: {} }) as unknown as FeatureAction;

const runTask = () => {
  const t = store.tasks.create({
    agent: "lead",
    requestedBy: "human",
    input: "Workflow: x\n\nAdd a health endpoint",
  });
  store.tasks.setState(t.id, "working");
  return t;
};

describe("plan tools", () => {
  it("are offered to agents that read an adaptive workflow only", () => {
    const names = (id: string) => agentToolSpecs(spec(id)).map((t) => t.name);
    for (const id of ["lead", "planner", "builder"]) {
      expect(names(id)).toEqual(
        expect.arrayContaining(["get_plan", "set_plan", "update_plan"]),
      );
    }
    expect(names("ops")).not.toContain("set_plan");
    expect(spec("lead").workflows?.find((w) => w.name === "x")?.kind).toBe(
      "adaptive",
    );
  });

  it("are gated by adaptive_workflow/2", async () => {
    const { gate } = prolog(agentsDir);
    const decide = async (who: string, workflow: string) =>
      (
        await gate({
          agent: who,
          action: plan("set", workflow),
          spec: spec(who),
        })
      ).decision;
    expect(await decide("lead", "x")).toBe("allow");
    expect(await decide("planner", "x")).toBe("allow");
    expect(await decide("lead", "seq")).toBe("deny");
    expect(await decide("ops", "x")).toBe("deny");
    const r = await gate({
      agent: "lead",
      action: plan("get", "x"),
      spec: spec("lead"),
    });
    expect(r.rule).toBe("adaptive_workflow/2");
  });

  it("let the planner store the plan on its caller's task, and the lead run it", () => {
    const run = runTask();
    const planning = store.tasks.create({
      agent: "planner",
      requestedBy: "lead",
      parentTaskId: run.id,
      input: "Workflow: x, step: plan\n\nAdd a health endpoint",
    });
    const planThread = `task:${planning.id}`;
    const leadThread = `task:${run.id}`;

    const bad = call(
      "planner",
      "set_plan",
      {
        workflow: "x",
        ...PLAN,
        steps: [
          ...PLAN.steps,
          { id: "deploy", template: "deploy", title: "x" },
        ],
      },
      planThread,
    );
    expect(bad).toContain("error: the plan was not stored");
    expect(bad).toContain("template 'deploy' is not in the library");
    expect(store.plans.get(run.id)).toBeNull();

    const stored = call(
      "planner",
      "set_plan",
      { workflow: "x", ...PLAN },
      planThread,
    );
    expect(stored).toContain(`stored v1`);
    expect(stored).toContain(
      `Plan v1 for task ${run.id} (x): size small, approval pending`,
    );
    expect(stored).toContain(
      "- review [pending] review → reviewer: Review it (after build)",
    );
    expect(stored).toContain("needs approval");
    // The same plan again (a replayed turn) stores nothing.
    expect(
      call("planner", "set_plan", { workflow: "x", ...PLAN }, planThread),
    ).toContain("unchanged: this is already v1");

    expect(
      call(
        "lead",
        "update_plan",
        { workflow: "x", approval: "approved", note: "ok" },
        leadThread,
      ),
    ).toContain("approval approved (v1)");
    const sub = store.tasks.create({
      agent: "builder",
      requestedBy: "lead",
      parentTaskId: run.id,
      input: "Workflow: x, step: build\n\nAdd the endpoint",
    });
    store.tasks.setState(sub.id, "working");
    expect(call("lead", "get_plan", { workflow: "x" }, leadThread)).toContain(
      "- build [running]",
    );
    store.tasks.setState(sub.id, "completed", { result: "branch b" });
    const marked = call(
      "lead",
      "update_plan",
      { workflow: "x", step: "review", status: "skipped", note: "tiny" },
      leadThread,
    );
    expect(marked).toContain("2/2 done");

    const events = store.tasks
      .events(run.id)
      .filter((e) => e.type === "plan.updated");
    expect(events.map((e) => e.data.by)).toEqual(["planner", "lead", "lead"]);
  });

  it("refuse runs outside the caller's chain, wrong workflows and bad updates", () => {
    const run = runTask();
    const other = runTask();
    const thread = `task:${run.id}`;
    expect(call("lead", "get_plan", { workflow: "x" }, thread)).toBe(
      `no plan yet for task ${run.id}`,
    );
    expect(
      call("lead", "get_plan", { workflow: "x", task_id: other.id }, thread),
    ).toContain("is neither your task nor above it");
    expect(call("lead", "get_plan", { workflow: "seq" }, thread)).toContain(
      "is sequence, not adaptive",
    );
    expect(call("lead", "get_plan", { workflow: "x" }, "t-human")).toContain(
      "only from a task's thread",
    );
    expect(
      call("lead", "update_plan", { workflow: "x", step: "b" }, thread),
    ).toContain("no plan yet");
    // A trivial plan needs no approval under above-size: trivial.
    call(
      "lead",
      "set_plan",
      {
        workflow: "x",
        ...PLAN,
        size: "trivial",
        steps: [PLAN.steps[0]],
      },
      thread,
    );
    expect(
      call(
        "lead",
        "update_plan",
        { workflow: "x", approval: "approved" },
        thread,
      ),
    ).toContain("needs no approval");
    expect(
      call(
        "lead",
        "update_plan",
        { workflow: "x", step: "nope", status: "done" },
        thread,
      ),
    ).toContain("'step' must be one of build");
    expect(
      call(
        "lead",
        "update_plan",
        { workflow: "x", step: "build", status: "great" },
        thread,
      ),
    ).toContain("'status' must be one of");
    expect(call("lead", "set_plan", { size: "small" }, thread)).toContain(
      "needs a non-empty string 'workflow'",
    );
  });
});

describe("plan routes", () => {
  let app: Hono;
  const BASE = "http://127.0.0.1:7777";
  const auth = { authorization: "Bearer t" };
  beforeEach(() => {
    app = createApp({
      ids: systemIds,
      clock: systemClock,
      store,
      agentsDir,
      token: "t",
      port: 7777,
      ...prolog(agentsDir),
    });
  });

  it("show the library and each run's plan", async () => {
    const run = runTask();
    call("lead", "set_plan", { workflow: "x", ...PLAN }, `task:${run.id}`);
    const res = await app.request(`${BASE}/api/workflows/x`, { headers: auth });
    const detail = (await res.json()) as {
      kind: string;
      runs: { task: string; step?: string }[];
      kindView: {
        settings: Record<string, unknown>;
        library: { name: string; agent?: string }[];
        plans: {
          task: string;
          size: string;
          steps: { id: string; agent?: string; level: number }[];
        }[];
      };
    };
    expect(detail.kind).toBe("adaptive");
    expect(detail.runs.map((r) => r.task)).toEqual([run.id]);
    // No step chip while the plan waits for approval (ADR 0123).
    expect(detail.runs[0]?.step).toBeUndefined();
    expect(detail.kindView.settings).toMatchObject({
      planner: "planner",
      maxSteps: 3,
      approval: "above-size",
    });
    expect(detail.kindView.library.map((t) => t.name)).toEqual([
      "build",
      "review",
    ]);
    expect(detail.kindView.plans[0]).toMatchObject({
      task: run.id,
      size: "small",
      approval: "pending",
      title: "Add a health endpoint",
      // Nothing is ready while the plan waits for approval.
      current: [],
    });
    expect(
      detail.kindView.plans[0]?.steps.map((s) => [s.id, s.agent, s.level]),
    ).toEqual([
      ["build", "builder", 0],
      ["review", "reviewer", 1],
    ]);

    const plan = await app.request(`${BASE}/api/tasks/${run.id}/plan`, {
      headers: auth,
    });
    expect(plan.status).toBe(200);
    expect(await plan.json()).toMatchObject({ task: run.id, version: 1 });

    // Approved, the chip names the first ready step of the plan: build 1/2.
    call(
      "lead",
      "update_plan",
      { workflow: "x", approval: "approved" },
      `task:${run.id}`,
    );
    const again = await app.request(`${BASE}/api/workflows/x`, {
      headers: auth,
    });
    const after = (await again.json()) as {
      runs: { step?: string; stepIndex?: number; steps: number }[];
    };
    expect(after.runs[0]).toMatchObject({
      step: "build",
      stepIndex: 1,
      steps: 2,
    });
    const none = await app.request(`${BASE}/api/tasks/t_nope/plan`, {
      headers: auth,
    });
    expect(none.status).toBe(404);
  });
});
