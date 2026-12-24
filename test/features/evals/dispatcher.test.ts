// The labelling dispatcher (L2): each tick makes a labeller task and its job for
// the oldest queued items, within the settings' limits, and retries a failed one.
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { gitWorkspace } from "../../../src/adapters/git/workspace.ts";
import { SqliteStore } from "../../../src/adapters/sqlite/sqlite-store.ts";
import { splitOf } from "../../../src/features/evals/domain/judge.ts";
import { judge, SHA } from "./label-seed.ts";

const repo = resolve(".");
const MISSING = "/nonexistent/project";
// Loaded per call, so each test reports the missing module on its own.
const mod = () => import("../../../src/features/evals/adapters/labelling.ts");
type Deps = Parameters<Awaited<ReturnType<typeof mod>>["labellingTick"]>[0];

let store: SqliteStore;
let specs: Record<string, object>;
let events: { type: string }[];
let timers: number[];
let nextTaskId: () => string;
let n = 0;

beforeEach(() => {
  store = new SqliteStore(":memory:");
  events = [];
  timers = [];
  nextTaskId = () => `t_new${n++}`;
  specs = {
    "eval-labeller": {
      route: "claude-code",
      labelsEvals: true,
      maxBudgetUsd: 1,
      workspace: repo,
      workspaces: ["~", "/"],
    },
    builder: { route: "claude-code", workspace: MISSING },
  };
});

const deps = () =>
  ({
    store,
    definitions: {
      root: { repoDir: repo, definitionsDir: repo },
      spec: (id: string) => ({ id, ...specs[id] }),
    },
    ids: { uuid: () => `id_${n++}`, taskId: () => nextTaskId() },
    events: { emit: (e: { type: string }) => events.push(e) },
    clock: {
      now: () => Date.now(),
      every: (ms: number) => {
        timers.push(ms);
        return () => {};
      },
    },
    workspace: gitWorkspace,
  }) as unknown as Deps;

function seed(
  id: string,
  o: {
    agent?: string;
    by?: "human" | "evals:e_h";
    parent?: string;
    workspace?: string;
  } = {},
) {
  store.tasks.create({
    id,
    agent: o.agent ?? "builder",
    requestedBy: o.by ?? "human",
    input: "do it",
    ...(o.parent && { parentTaskId: o.parent }),
    ...(o.workspace && { workspace: o.workspace }),
  });
}
/** A judged task for each id, judged one hour apart in the order given. */
function queue(...ids: string[]) {
  ids.forEach((id, i) => {
    seed(id);
    judge(store.evals, id, "fail", { at: `2026-12-19T1${i}:00:00.000Z` });
  });
}
const settings = (patch: object = {}) =>
  store.evals.setLabellingSettings({ enabled: true, ...patch });
const tick = async () => (await mod()).labellingTick(deps(), Date.now());
const made = (by: "evals:label" | "evals:label-trial" = "evals:label") =>
  store.tasks.list({ requestedBy: by });
const jobs = () => store.evals.labelJobs();
function end(id: string, state: "completed" | "failed", error?: string) {
  store.tasks.setState(id, "working");
  store.tasks.setState(id, state, { ...(error && { error }) });
}
function human(taskId: string) {
  store.evals.addLabel({
    id: `l_${n++}`,
    taskId,
    rubric: "overall",
    verdict: "pass",
    by: "human",
    split: splitOf(taskId),
    at: new Date().toISOString(),
  });
}
function holdOut(taskId: string) {
  store.evals.createRun({
    id: "e_h",
    target: "builder",
    suite: "holdout",
    kind: "regression",
    gitSha: null,
    dirty: false,
    trials: 1,
    status: "completed",
    costUsd: 0,
    createdBy: "human",
    startedAt: "2026-12-19T08:00:00.000Z",
    endedAt: null,
    pid: null,
    host: null,
  });
  seed(taskId, { by: "evals:e_h" });
  judge(store.evals, taskId, "fail");
}

describe("labellingTick", () => {
  it("makes no task and no job while labelling is off", async () => {
    queue("t_a");
    await tick();
    expect(made()).toEqual([]);
    expect(jobs()).toEqual([]);
  });

  it("dispatches up to maxRunning, oldest judged first, with a job each", async () => {
    queue("t_c", "t_a", "t_b");
    settings();
    await tick();
    await tick();
    const tasks = made();
    expect(tasks.map((t) => t.input).sort()).toEqual([
      "Label item t_a:overall.",
      "Label item t_c:overall.",
    ]);
    for (const t of tasks) {
      expect(t).toMatchObject({ agent: "eval-labeller", budgetUsd: 1 });
      expect(jobs()).toContainEqual(
        expect.objectContaining({
          labelTaskId: t.id,
          rubric: "overall",
          state: "working",
          attempt: 1,
        }),
      );
    }
    expect(jobs()).toHaveLength(2);
    expect(events.filter((e) => e.type === "message_queued")).toHaveLength(2);
  });

  it("budgets a task at taskUsd when that is under the agent's maximum", async () => {
    queue("t_a");
    settings({ taskUsd: 0.5 });
    await tick();
    expect(made()[0]?.budgetUsd).toBe(0.5);
  });

  it("leaves no job and keeps the item queued when the task insert fails", async () => {
    queue("t_a");
    settings();
    const good = nextTaskId;
    nextTaskId = () => "t_a";
    const { labellingTick } = await mod();
    try {
      labellingTick(deps(), Date.now());
    } catch {
      // whether the tick throws or logs is not part of the behaviour
    }
    expect(jobs()).toEqual([]);
    nextTaskId = good;
    await tick();
    expect(jobs()).toMatchObject([{ taskId: "t_a", attempt: 1 }]);
  });

  it.each([true, false])(
    "retries a failed labelling task once, then fails the job (enabled=%s)",
    async (enabled) => {
      queue("t_a");
      settings();
      await tick();
      settings({ enabled });
      end(made()[0]?.id as string, "failed", "boom");
      await tick();
      expect(jobs()).toMatchObject([
        { attempt: 1, state: "retried" },
        { attempt: 2, state: "working" },
      ]);
      expect(made()).toHaveLength(2);
      end(jobs()[1]?.labelTaskId as string, "failed", "boom again");
      await tick();
      await tick();
      expect(jobs()[1]).toMatchObject({ state: "failed", error: "boom again" });
      expect(jobs()).toHaveLength(2);
      expect(made()).toHaveLength(2);
    },
  );

  it.each([true, false])(
    "does not retry a failed task for an item a human has labelled meanwhile (enabled=%s)",
    async (enabled) => {
      queue("t_a");
      settings();
      await tick();
      settings({ enabled });
      human("t_a");
      end(made()[0]?.id as string, "failed", "boom");
      await tick();
      expect(jobs()).toMatchObject([{ attempt: 1, state: "failed" }]);
      expect(made()).toHaveLength(1);
    },
  );

  it.each(["labelled", "unsure"] as const)(
    "leaves a job a submission ended as %s alone when its task completes",
    async (state) => {
      queue("t_a");
      settings();
      await tick();
      store.evals.updateLabelJob(jobs()[0]?.id as string, { state });
      end(made()[0]?.id as string, "completed");
      await tick();
      expect(jobs()).toMatchObject([{ state }]);
      expect(made()).toHaveLength(1);
    },
  );

  it("fails a job of an older rubric version instead of retrying it", async () => {
    queue("t_a");
    seed("t_old", { agent: "eval-labeller" });
    store.evals.insertLabelJob({
      id: "lj_old",
      taskId: "t_a",
      rubric: "overall",
      rubricSha: SHA,
      attempt: 1,
      labelTaskId: "t_old",
      state: "working",
      verdict: null,
      rationale: null,
      evidence: [],
      error: null,
      model: null,
      createdAt: new Date().toISOString(),
      endedAt: null,
    });
    end("t_old", "failed", "boom");
    await tick();
    expect(jobs()).toMatchObject([{ id: "lj_old", state: "failed" }]);
  });

  it("counts each running task at its full budget against dailyUsd", async () => {
    queue("t_a", "t_b", "t_c", "t_d");
    settings({ maxRunning: 5, dailyUsd: 2 });
    await tick();
    await tick();
    expect(made()).toHaveLength(2);
  });

  it("does not count the cost of a running task on top of its budget", async () => {
    queue("t_a", "t_b", "t_c");
    settings({ maxRunning: 1, dailyUsd: 2 });
    await tick();
    store.tasks.addCost(made()[0]?.id as string, 0.9);
    settings({ maxRunning: 5 });
    await tick();
    expect(made()).toHaveLength(2);
  });

  it("counts what today's finished labelling tasks cost against dailyUsd", async () => {
    queue("t_a");
    settings({ dailyUsd: 2 });
    store.tasks.create({
      id: "t_spent",
      agent: "eval-labeller",
      requestedBy: "evals:label",
      input: "earlier",
    });
    store.tasks.addCost("t_spent", 1.5);
    end("t_spent", "completed");
    await tick();
    expect(made()).toHaveLength(1);
    expect(jobs()).toEqual([]);
  });

  it("dispatches no held-out item and no judge or labeller task", async () => {
    holdOut("t_h");
    for (const [id, agent] of [
      ["t_j", "eval-judge"],
      ["t_l", "eval-labeller"],
    ] as const) {
      seed(id, { agent });
      judge(store.evals, id, "fail");
    }
    settings({ maxRunning: 5 });
    await tick();
    expect(made()).toEqual([]);
  });

  it.each([
    ["the judged task's repo top", resolve("test"), MISSING, repo],
    ["else the judged agent's default", undefined, repo, repo],
    ["a missing path as it is", undefined, MISSING, MISSING],
  ])("sets the workspace to %s", async (_name, own, fallback, expected) => {
    specs.builder = { route: "claude-code", workspace: fallback };
    seed("t_a", own === undefined ? {} : { workspace: own });
    judge(store.evals, "t_a", "fail");
    settings();
    await tick();
    expect(made()[0]?.workspace).toBe(expected);
  });

  it("names a folder outside any repo when neither has a workspace", async () => {
    specs.builder = { route: "claude-code" };
    queue("t_a");
    settings();
    await tick();
    const { workspace } = made()[0] ?? {};
    expect(workspace).toBeTruthy();
    const target = { id: "x", route: "claude-code" } as Parameters<
      typeof gitWorkspace.taskWorkspace
    >[1];
    expect(gitWorkspace.taskWorkspace(repo, target, workspace)).toHaveProperty(
      "error",
    );
  });

  it("keeps labelling tasks out of the sampler's candidates", async () => {
    queue("t_a");
    settings();
    await tick();
    const id = made()[0]?.id as string;
    end(id, "completed");
    const sampled = store.evals.sampleTasks("1970-01-01T00:00:00.000Z");
    expect(sampled.map((t) => t.id)).not.toContain(id);
  });
});

describe("startLabelling", () => {
  it("ticks at once, every 5 minutes, and a restart makes no second task", async () => {
    queue("t_a");
    settings();
    const { startLabelling } = await mod();
    const stop = startLabelling(deps());
    expect(made()).toHaveLength(1);
    expect(timers).toEqual([5 * 60_000]);
    stop();
    startLabelling(deps())();
    expect(made()).toHaveLength(1);
    expect(jobs()).toHaveLength(1);
  });
});

describe("labelItem", () => {
  const label = async (ref: string, opts?: object) =>
    (await mod()).labelItem(deps(), ref, opts);

  it("makes a job and task even when off and dailyUsd is spent", async () => {
    queue("t_a");
    settings({ enabled: false, dailyUsd: 0 });
    const out = await label("t_a:overall");
    expect(out).toEqual({ taskId: made()[0]?.id });
    expect(made()[0]?.budgetUsd).toBe(1);
    expect(jobs()).toMatchObject([{ taskId: "t_a", state: "working" }]);
  });

  it.each([
    ["a human-labelled item", () => human("t_a"), "t_a"],
    ["a held-out item", () => holdOut("t_h"), "t_h"],
    ["an unjudged item", () => seed("t_u"), "t_u"],
  ])("refuses %s", async (_name, arrange, id) => {
    queue("t_a");
    arrange();
    expect(await label(`${id}:overall`)).toHaveProperty("error");
    expect(made()).toEqual([]);
    expect(jobs()).toEqual([]);
  });

  it("refuses an item already being labelled", async () => {
    queue("t_a");
    await label("t_a:overall");
    expect(await label("t_a:overall")).toHaveProperty("error");
    expect(made()).toHaveLength(1);
  });

  it("runs a trial with no job, even on a human-labelled item", async () => {
    queue("t_a");
    human("t_a");
    const out = await label("t_a:overall", { trial: true });
    expect(out).toEqual({ taskId: made("evals:label-trial")[0]?.id });
    expect(jobs()).toEqual([]);
  });

  it("refuses an agent that is not a labeller", async () => {
    queue("t_a");
    const out = await label("t_a:overall", { agent: "builder" });
    expect(out).toHaveProperty("error");
    expect(store.tasks.list()).toHaveLength(1);
  });
});
