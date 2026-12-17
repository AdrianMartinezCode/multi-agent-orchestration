// Workflow runs are tasks whose input starts "Workflow: <name>"; the current step
// is derived from the open subtasks, nothing is stored (ADR 0115, ui redesign
// step 8). Also the `workflows` fields on teams and agents.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { runWorkflowName } from "../src/core/app/queries/workflow-runs.ts";
import type { Task } from "../src/ports/store/task.ts";
import { systemClock } from "./clock.ts";
import { prolog } from "./prolog.ts";

const TOKEN = "test-token";
const BASE = "http://127.0.0.1:7777";
const auth = { authorization: `Bearer ${TOKEN}` };

let root: string;
let store: SqliteStore;
let app: Hono;

const write = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};

const agent = (id: string, extra = "") =>
  write(
    join(root, "agents", id, "agent.md"),
    `---\nmodel: default\n${extra}---\nPrompt.\n`,
  );

const step = (name: string, title: string, extra = "") =>
  write(
    join(root, "workflows", "dev-change", `${name}.md`),
    `---\nname: ${name}\ndescription: ${title}\n${extra}---\nText of ${name}.\n`,
  );

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "workflow-runs-"));
  store = new SqliteStore(join(root, "agents.db"));
  agent("lead");
  // Named by the agent and by its team: listed once.
  agent("builder", "workflows: [dev-change]\n");
  agent("reviewer");
  agent("scout");
  agent("loner");
  write(
    join(root, "teams", "dev", "team.md"),
    "---\nname: Software development\ndescription: Builds things\nlead: lead\nmembers: [builder, reviewer, scout]\nworkflows: [dev-change]\n---\nCharter.\n",
  );
  write(
    join(root, "teams", "empty", "team.md"),
    "---\nname: Empty\ndescription: No workflows\nlead: loner\n---\nCharter.\n",
  );
  write(
    join(root, "workflows", "dev-change", "WORKFLOW.md"),
    "---\nname: dev-change\ndescription: dev-change workflow\n---\nBody.\n",
  );
  step("spec", "Write the spec", "agent: lead\norder: 1\nnext: [build]\n");
  step("build", "Build it", "agent: builder\norder: 2\nnext: [review]\n");
  step("review", "Review it", "agent: reviewer\norder: 3\nnext: [fix]\n");
  step("fix", "Fix it", "agent: builder\norder: 4\nnext: [review]\n");
  step("finish", "Report", "order: 5\ngate: human\n");
  const agentsDir = join(root, "agents");
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir,
    token: TOKEN,
    port: 7777,
    ...prolog(agentsDir),
  });
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const get = async <T>(path: string): Promise<T> => {
  const res = await app.request(`${BASE}${path}`, { headers: auth });
  expect(res.status).toBe(200);
  return (await res.json()) as T;
};

const INPUT = "Workflow: dev-change, file: spec.md\nWorkspace: /repo\n\n";

/** An open run for `lead`, with its subtasks in the order given (oldest first). */
const run = (children: { agent: string; final?: boolean }[] = []): Task => {
  const task = store.tasks.create({
    agent: "lead",
    requestedBy: "human",
    input: `${INPUT}Add a login page`,
  });
  store.tasks.setState(task.id, "working");
  for (const c of children) {
    const child = store.tasks.create({
      agent: c.agent,
      requestedBy: "lead",
      parentTaskId: task.id,
      input: "Workflow: dev-change, file: x.md\n\nDo it",
    });
    store.tasks.setState(child.id, "working");
    if (c.final) store.tasks.setState(child.id, "completed", { result: "ok" });
  }
  return task;
};

const taskView = async (id: string) =>
  (await get<{ task: Record<string, unknown> }>(`/api/tasks/${id}`)).task;

describe("runWorkflowName", () => {
  it("reads the name after 'Workflow: ' and drops trailing punctuation", () => {
    expect(runWorkflowName("Workflow: dev-change, file: spec.md\nx")).toBe(
      "dev-change",
    );
    expect(runWorkflowName("Workflow: dev-change fix the bug")).toBe(
      "dev-change",
    );
    expect(runWorkflowName("Workflow: dev-change")).toBe("dev-change");
    expect(runWorkflowName("Workflow: dev-change.")).toBe("dev-change");
  });

  it("is undefined unless the input starts with it", () => {
    expect(runWorkflowName("workflow: dev-change")).toBeUndefined();
    expect(runWorkflowName("Please run Workflow: dev-change")).toBeUndefined();
    expect(runWorkflowName("\nWorkflow: dev-change")).toBeUndefined();
    expect(runWorkflowName("Workflow: ")).toBeUndefined();
    expect(runWorkflowName("")).toBeUndefined();
  });
});

describe("the step of a task", () => {
  it("is the step of the run's own agent when it has no open subtask", async () => {
    const t = run();
    expect(await taskView(t.id)).toMatchObject({
      workflow: "dev-change",
      step: "spec",
    });
  });

  it("is the step of the newest open subtask's agent", async () => {
    const t = run([{ agent: "reviewer" }]);
    expect(await taskView(t.id)).toMatchObject({ step: "review" });
  });

  it("is no step when two steps name the agent", async () => {
    const t = run([{ agent: "builder" }]);
    const view = await taskView(t.id);
    expect(view.workflow).toBe("dev-change");
    expect("step" in view).toBe(false);
  });

  it("follows the newest open subtask, not the oldest", async () => {
    const a = run([{ agent: "reviewer" }, { agent: "builder" }]);
    expect("step" in (await taskView(a.id))).toBe(false);
    const b = run([{ agent: "builder" }, { agent: "reviewer" }]);
    expect(await taskView(b.id)).toMatchObject({ step: "review" });
  });

  it("skips subtasks that are done", async () => {
    const t = run([{ agent: "reviewer" }, { agent: "builder", final: true }]);
    expect(await taskView(t.id)).toMatchObject({ step: "review" });
  });

  it("is no step when the open subtask's agent is in no step", async () => {
    const t = run([{ agent: "scout" }]);
    const view = await taskView(t.id);
    expect(view.workflow).toBe("dev-change");
    expect("step" in view).toBe(false);
  });

  it("is no step once the run is over", async () => {
    const t = run();
    store.tasks.setState(t.id, "completed", { result: "done" });
    const view = await taskView(t.id);
    expect(view.workflow).toBe("dev-change");
    expect("step" in view).toBe(false);
  });

  it("names the workflow even when it does not exist, with no step", async () => {
    const t = store.tasks.create({
      agent: "lead",
      requestedBy: "human",
      input: "Workflow: ghost\n\nx",
    });
    const view = await taskView(t.id);
    expect(view.workflow).toBe("ghost");
    expect("step" in view).toBe(false);
  });

  it("leaves a task that is not a workflow run alone", async () => {
    const t = store.tasks.create({
      agent: "lead",
      requestedBy: "human",
      input: "Fix the login page",
    });
    const view = await taskView(t.id);
    expect("workflow" in view).toBe(false);
    expect("step" in view).toBe(false);
  });

  it("shows on the list, the children and the chain of a task", async () => {
    const t = run([{ agent: "reviewer" }]);
    const all = await get<Task[]>("/api/tasks");
    expect(all.find((x) => x.id === t.id)).toMatchObject({ step: "review" });
    const detail = await get<{ children: Task[] }>(`/api/tasks/${t.id}`);
    expect(detail.children[0]).toMatchObject({
      workflow: "dev-change",
      step: "review",
    });
    const child = detail.children[0] as Task;
    const down = await get<{ chain: Task[] }>(`/api/tasks/${child.id}`);
    expect(down.chain[0]).toMatchObject({ id: t.id, step: "review" });
  });
});

describe("GET /api/workflows/:name runs", () => {
  type Run = Record<string, unknown>;
  const runs = async (name = "dev-change") =>
    (await get<{ runs: Run[] }>(`/api/workflows/${name}`)).runs;

  it("lists the runs newest first with step, position and cost", async () => {
    const old = store.tasks.create({
      agent: "lead",
      requestedBy: "human",
      input: `${INPUT}Old request`,
    });
    store.tasks.setState(old.id, "working");
    store.tasks.setState(old.id, "completed", { result: "done" });
    const t = store.tasks.create({
      agent: "lead",
      requestedBy: "human",
      input: `${INPUT}Add a login page\nmore`,
      budgetUsd: 2,
    });
    store.tasks.setState(t.id, "working");
    store.tasks.addCost(t.id, 0.5);
    const child = store.tasks.create({
      agent: "reviewer",
      requestedBy: "lead",
      parentTaskId: t.id,
      input: "Workflow: dev-change, file: review.md\n\nReview",
    });
    store.tasks.setState(child.id, "working");
    const list = await runs();
    expect(list).toHaveLength(2);
    expect(list[0]).toStrictEqual({
      task: t.id,
      title: "Add a login page",
      state: "working",
      costUsd: 0.5,
      budgetUsd: 2,
      step: "review",
      stepIndex: 3,
      steps: 5,
      thread: `task:${t.id}`,
      createdAt: store.tasks.get(t.id)?.createdAt,
    });
    expect(list[1]).toMatchObject({
      task: old.id,
      state: "completed",
      steps: 5,
    });
    expect("step" in (list[1] as Run)).toBe(false);
    expect("stepIndex" in (list[1] as Run)).toBe(false);
    expect("budgetUsd" in (list[1] as Run)).toBe(false);
  });

  it("does not count a step's own subtask as a run", async () => {
    const t = run([{ agent: "reviewer" }, { agent: "builder" }]);
    const list = await runs();
    expect(list.map((r) => r.task)).toEqual([t.id]);
  });

  it("leaves out tasks of other workflows and plain tasks", async () => {
    run();
    store.tasks.create({
      agent: "lead",
      requestedBy: "human",
      input: "Workflow: server-health\n\nx",
    });
    store.tasks.create({
      agent: "lead",
      requestedBy: "human",
      input: "Hello",
    });
    expect(await runs()).toHaveLength(1);
  });

  it("is an empty list for a workflow with no runs", async () => {
    expect(await runs()).toStrictEqual([]);
  });
});

describe("GET /api/workflows run counts", () => {
  type Row = { name: string; runs: number; running: number };
  const rows = async () =>
    (await get<{ workflows: Row[] }>("/api/workflows")).workflows;

  it("gives every row zero runs when no task names a workflow", async () => {
    expect(await rows()).toStrictEqual([
      { ...(await rows())[0], name: "dev-change", runs: 0, running: 0 },
    ]);
  });

  it("counts runs and the ones still open, not a step's own subtask", async () => {
    run([{ agent: "reviewer" }, { agent: "builder" }]);
    const done = run();
    store.tasks.setState(done.id, "completed", { result: "ok" });
    const waiting = store.tasks.create({
      agent: "lead",
      requestedBy: "human",
      input: `${INPUT}Queued`,
    });
    expect(store.tasks.get(waiting.id)?.state).toBe("submitted");
    store.tasks.create({
      agent: "lead",
      requestedBy: "human",
      input: "Workflow: server-health\n\nx",
    });
    const row = (await rows()).find((r) => r.name === "dev-change");
    expect(row).toMatchObject({ runs: 3, running: 2 });
  });

  it("counts a prose request's task as the run of its steps, open while it is", async () => {
    // The lead's task names the workflow in its body, not on its first line:
    // its steps are one run, open while the lead's task is, even between steps.
    const lead = store.tasks.create({
      agent: "lead",
      requestedBy: "external:desktop",
      input: "# Reorganise the rules\n\n**Workflow:** use `dev-change`.",
    });
    store.tasks.setState(lead.id, "working");
    for (const [agent, file] of [
      ["builder", "build.md"],
      ["reviewer", "review.md"],
    ] as const) {
      const step = store.tasks.create({
        agent,
        requestedBy: "lead",
        parentTaskId: lead.id,
        input: `Workflow: dev-change, file: ${file}\n\nDo it`,
      });
      store.tasks.setState(step.id, "working");
      store.tasks.setState(step.id, "completed", { result: "ok" });
    }
    const row = (await rows()).find((r) => r.name === "dev-change");
    expect(row).toMatchObject({ runs: 1, running: 1 });
    const detail = await get<{ runs: Record<string, unknown>[] }>(
      "/api/workflows/dev-change",
    );
    expect(detail.runs).toHaveLength(1);
    expect(detail.runs[0]).toMatchObject({
      task: lead.id,
      title: "Reorganise the rules",
      state: "working",
    });
  });

  it("agrees with the runs of the detail", async () => {
    run([{ agent: "reviewer" }]);
    const detail = await get<{ runs: { state: string }[] }>(
      "/api/workflows/dev-change",
    );
    const row = (await rows()).find((r) => r.name === "dev-change");
    expect(row?.runs).toBe(detail.runs.length);
  });
});

describe("GET /api/threads workflow and step", () => {
  it("come from the newest run of the thread, and are absent otherwise", async () => {
    const t = run([{ agent: "reviewer" }]);
    store.enqueue({
      thread: t.thread,
      from: "human",
      to: "lead",
      kind: "task",
      body: "Add a login page",
      hops: 0,
    });
    store.enqueue({
      thread: "plain",
      from: "human",
      to: "lead",
      kind: "tell",
      body: "Hi",
      hops: 0,
    });
    const threads = await get<Record<string, unknown>[]>("/api/threads");
    expect(threads.find((x) => x.id === t.thread)).toMatchObject({
      workflow: "dev-change",
      step: "review",
    });
    const plain = threads.find((x) => x.id === "plain") ?? {};
    expect("workflow" in plain).toBe(false);
    expect("step" in plain).toBe(false);
  });

  it("keeps the workflow and drops the step when the step is ambiguous", async () => {
    const t = run([{ agent: "builder" }]);
    store.enqueue({
      thread: t.thread,
      from: "human",
      to: "lead",
      kind: "task",
      body: "x",
      hops: 0,
    });
    const threads = await get<Record<string, unknown>[]>("/api/threads");
    const row = threads.find((x) => x.id === t.thread) ?? {};
    expect(row.workflow).toBe("dev-change");
    expect("step" in row).toBe(false);
  });
});

describe("workflows on teams and agents", () => {
  it("GET /api/teams lists the workflows a team attaches, [] for none", async () => {
    const teams =
      await get<{ id: string; workflows: string[] }[]>("/api/teams");
    expect(teams.find((t) => t.id === "dev")?.workflows).toStrictEqual([
      "dev-change",
    ]);
    expect(teams.find((t) => t.id === "empty")?.workflows).toStrictEqual([]);
  });

  it("GET /api/agents lists each workflow with the steps naming the agent", async () => {
    const agents =
      await get<
        { id: string; workflows?: { name: string; steps: string[] }[] }[]
      >("/api/agents");
    const by = (id: string) => agents.find((a) => a.id === id);
    expect(by("builder")?.workflows).toStrictEqual([
      { name: "dev-change", steps: ["build", "fix"] },
    ]);
    expect(by("reviewer")?.workflows).toStrictEqual([
      { name: "dev-change", steps: ["review"] },
    ]);
    expect(by("lead")?.workflows).toStrictEqual([
      { name: "dev-change", steps: ["spec"] },
    ]);
  });

  it("GET /api/agents leaves workflows out for an agent no step names", async () => {
    const agents = await get<Record<string, unknown>[]>("/api/agents");
    const by = (id: string) => agents.find((a) => a.id === id) ?? {};
    // scout is in team dev, which attaches the workflow, but no step names it.
    expect("workflows" in by("scout")).toBe(false);
    expect("workflows" in by("loner")).toBe(false);
  });

  it("GET /api/agents/:id gives the names it can read, its own and its team's", async () => {
    for (const [id, names] of [
      ["builder", ["dev-change"]],
      ["scout", ["dev-change"]],
      ["loner", []],
    ] as const) {
      const d = await get<{ workflows: string[] }>(`/api/agents/${id}`);
      expect(d.workflows, id).toStrictEqual(names);
    }
  });
});
