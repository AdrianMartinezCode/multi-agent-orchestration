// The labeller's two tools (L2 P5): get_label_item reads the item the current
// task names, blind to how it was judged; submit_label checks the evidence and
// writes the label with its job.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { SqliteDecisionReader } from "../../../src/adapters/out/sqlite/sqlite-decision.reader.ts";
import type { AgentSpec } from "../../../src/core/agent/domain/model/agent-spec.ts";
import type { FindAgentQuery } from "../../../src/core/agent/queries/find-agent/find-agent.query.ts";
import type { ChainContext } from "../../../src/core/engine/tool-call/interceptor.ts";
import { refusalAsError } from "../../../src/core/engine/tool-call/steps/stop.ts";
import type { FindTaskChainQuery } from "../../../src/core/task/queries/find-task-chain/find-task-chain.query.ts";
import type { ListSubtasksQuery } from "../../../src/core/task/queries/list-subtasks/list-subtasks.query.ts";
import { FsRubricRepository } from "../../../src/features/evals/adapters/out/fs/fs-rubric.repository.ts";
import { sqliteEvalsRepository } from "../../../src/features/evals/adapters/out/sqlite/evals-repositories.ts";
import type { SqliteLabelJobRepository } from "../../../src/features/evals/adapters/out/sqlite/sqlite-label-job.repository.ts";
import {
  blobSha,
  splitOf,
} from "../../../src/features/evals/domain/model/judge.ts";
import { storedStatus } from "../../../src/features/evals/domain/model/judge-week.ts";
import type { LabelJob } from "../../../src/features/evals/domain/model/label-job.ts";
import { evalLabelsModule } from "../../../src/features/evals/eval-labels.module.ts";
import type { EvalsRepository } from "../../../src/features/evals/ports/out/evals.repository.ts";
import { GetEvalItemUseCase } from "../../../src/features/evals/queries/get-eval-item/get-eval-item.use-case.ts";
import { IsHeldOutUseCase } from "../../../src/features/evals/queries/is-held-out/is-held-out.use-case.ts";
import { ListLabellingItemsQuery } from "../../../src/features/evals/queries/list-labelling-items/list-labelling-items.query.ts";
import type { FeatureTool } from "../../../src/features/types.ts";
import { DEFINITIONS } from "../../definitions.ts";
import { toolAnswer } from "../../support/tool-answer.ts";
import { judge, rate, SHA } from "./label-seed.ts";

const repo = DEFINITIONS;
const NOW = "2026-12-24T12:00:00.000Z";
// Loaded per call, so each test reports the missing module on its own.
const tools = () =>
  import("../../../src/features/evals/adapters/in/turn/label.tools.ts");

type Db = ReturnType<typeof openDatabase>;
let db: Db;
let evals: EvalsRepository;
/** The jobs' repository when a test replaces it. */
let labelJobs: SqliteLabelJobRepository | undefined;

function task(
  id: string,
  agent: string,
  o: { parent?: string; input?: string; result?: string } = {},
) {
  db.prepare(
    `INSERT INTO tasks (id, agent, requested_by, parent_task_id, thread, input,
                        state, result, cost_usd, created_at, updated_at)
     VALUES (?, ?, 'human', ?, ?, ?, 'completed', ?, 0, ?, ?)`,
  ).run(
    id,
    agent,
    o.parent ?? null,
    `task:${id}`,
    o.input ?? "add slugify",
    o.result ?? "done",
    NOW,
    NOW,
  );
}

let n = 0;
/** One audited tool call of the task's thread: a message in it, then the audit row. */
function call(taskId: string, term: string, decision = "allow", rule = "r1") {
  const mid = `m_${n++}`;
  db.prepare(
    `INSERT INTO messages (id, thread, from_agent, to_agent, kind, body, hops,
                           status, attempts, created_at, updated_at)
     VALUES (?, ?, 'human', 'builder', 'task', 'x', 0, 'done', 1, ?, ?)`,
  ).run(mid, `task:${taskId}`, NOW, NOW);
  db.prepare(
    `INSERT INTO audit (agent, action, args_json, decision, rule, message_id,
                        action_term, created_at)
     VALUES ('builder', 'tool:Read', '{}', ?, ?, ?, ?, ?)`,
  ).run(decision, rule, mid, term, NOW);
}

const STEP = "tool('Read',read('/a',none))";

beforeEach(() => {
  db = openDatabase(":memory:");
  evals = sqliteEvalsRepository(db, new SqliteDecisionReader(db));
  task("t_parent", "lead", {
    input: "PARENTINPUT",
    result: "PARENTRESULT",
  });
  task("t_item", "builder", { parent: "t_parent", result: "slugify added" });
  task("t_child", "scout", { parent: "t_item", result: "found it" });
  task("t_grand", "reviewer", { parent: "t_child" });
  task("t_jc", "eval-judge", { parent: "t_item" });
  task("t_lc", "eval-labeller-sonnet", { parent: "t_item" });
  task("t_other", "builder");
  task("t_label", "eval-labeller", {
    input: "Label item t_item:overall.\nRead it first.",
  });
  call("t_item", STEP);
  call("t_item", "tool('Bash',bash(x,x))", "deny", "bash_allowed/2");
  call("t_item", "send(lead)", "allow", "r3");
  call("t_child", "tool('Grep',grep(y))");
});
afterEach(() => {
  labelJobs = undefined;
  db.close();
});

const specs: Record<string, object> = {
  builder: { kind: "instantiated" },
  "eval-labeller-sonnet": { labelsEvals: true },
};

const repos = () => sqliteEvalsRepository(db, new SqliteDecisionReader(db));

/** The use cases of labels over the test's database and hand-made task reads. */
function builtUseCases() {
  type Row = Record<string, string | null>;
  const toTask = (r: Row) => ({
    id: r.id as string,
    agent: r.agent as string,
    thread: r.thread as string,
    input: r.input as string,
    state: r.state as string,
    requestedBy: r.requested_by as string,
    ...(r.parent_task_id !== null && { parentTaskId: r.parent_task_id }),
    ...(r.result !== null && { result: r.result }),
  });
  const get = (id: string) => {
    const r = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as
      | Row
      | undefined;
    return r ? toTask(r) : null;
  };
  const chain = (id: string) => {
    const out: ReturnType<typeof toTask>[] = [];
    for (let t = get(id); t; t = get(t.parentTaskId ?? "")) out.push(t);
    return out;
  };
  const children = (id: string) =>
    (
      db
        .prepare("SELECT * FROM tasks WHERE parent_task_id = ?")
        .all(id) as Row[]
    ).map(toTask);
  const own = repos();
  const deps = {
    ...own,
    labelJobs: labelJobs ?? own.labelJobs,
    findAgent: {
      execute: ({ id }: FindAgentQuery) => ({ id, ...specs[id] }),
    },
    findTaskChain: { execute: (q: FindTaskChainQuery) => chain(q.id) },
    listSubtasks: { execute: (q: ListSubtasksQuery) => children(q.taskId) },
    unitOfWork: { run: <T>(fn: () => T) => db.transaction(fn)() },
    ids: { uuid: () => `id_${n++}` },
    clock: { now: () => Date.parse(NOW) },
    projectRoot: { definitionsDir: repo },
  } as unknown as Parameters<typeof evalLabelsModule>[0];
  const getEvalItem = new GetEvalItemUseCase(
    deps.findTaskChain,
    own.evalTasks,
    new FsRubricRepository(repo),
    deps.findAgent,
  );
  return evalLabelsModule(
    deps,
    getEvalItem,
    new IsHeldOutUseCase(deps.findTaskChain, own.evalRuns),
    // These tools read no weekly judging.
    { execute: () => storedStatus(null, NOW) },
  );
}

function ctx(): ChainContext {
  return {
    spec: {
      id: "eval-labeller",
      kind: "instantiated",
      model: "opus",
      labelsEvals: true,
    },
    trigger: { thread: "task:t_label" },
    features: { evals: builtUseCases() },
  } as unknown as ChainContext;
}

/** toAction, prepare and execute as a turn does; an error at any of them as "error: ...". */
async function run(
  name: "GET_LABEL_ITEM" | "SUBMIT_LABEL",
  args: Record<string, unknown> = {},
): Promise<string> {
  const tool: FeatureTool = (await tools())[name];
  const fail = (e: string) => (e.startsWith("error:") ? e : `error: ${e}`);
  const made = tool.toAction({ id: "c1", name: tool.name, args });
  if ("error" in made) return fail(made.error);
  const c = ctx();
  const prepared = refusalAsError(() => tool.prepare?.(made.action, c) ?? made);
  if ("error" in prepared) return fail(prepared.error);
  const rule = `${tool.name}/1`;
  return toolAnswer(() =>
    tool.execute(prepared.action, c, { decision: "allow", rule }, {} as never),
  );
}
const get = async (args: Record<string, unknown> = {}) =>
  JSON.parse(await run("GET_LABEL_ITEM", args));

const STEP_EVIDENCE = {
  kind: "step",
  taskId: "t_item",
  step: 0,
  quote: "read('/a'",
};
const RESULT_EVIDENCE = { kind: "result", quote: "slugify added" };
const PASS = {
  verdict: "pass",
  rationale: "it works",
  evidence: [STEP_EVIDENCE, RESULT_EVIDENCE],
};

function job(state: LabelJob["state"] = "working"): void {
  evals.labelJobs.insert({
    id: "lj_1",
    taskId: "t_item",
    rubric: "overall",
    rubricSha: SHA,
    attempt: 1,
    labelTaskId: "t_label",
    state,
    verdict: null,
    rationale: null,
    evidence: [],
    error: null,
    model: null,
    createdAt: NOW,
    endedAt: null,
  });
}
const labelRows = () => db.prepare("SELECT * FROM eval_labels").all();

describe("the label tools", () => {
  it.each([
    ["GET_LABEL_ITEM", "get_label_item"],
    ["SUBMIT_LABEL", "submit_label"],
  ] as const)(
    "%s is offered only to an agent with labelsEvals",
    async (key, name) => {
      const tool = (await tools())[key];
      expect(tool.name).toBe(name);
      expect(tool.offered?.({ id: "x" } as AgentSpec)).toBe(false);
      expect(
        tool.offered?.({ id: "x", labelsEvals: true } as unknown as AgentSpec),
      ).toBe(true);
    },
  );

  it("have terms naming the task read and the verdict", async () => {
    const { GET_LABEL_ITEM, SUBMIT_LABEL } = await tools();
    const term = (tool: FeatureTool, args: Record<string, unknown>) => {
      const made = tool.toAction({ id: "c1", name: tool.name, args });
      return "error" in made ? made : tool.term(made.action, {} as never);
    };
    expect(term(GET_LABEL_ITEM, {})).toEqual(["get_label_item", "item"]);
    expect(term(GET_LABEL_ITEM, { task_id: "t_child" })).toEqual([
      "get_label_item",
      "t_child",
    ]);
    expect(term(SUBMIT_LABEL, PASS)).toEqual(["submit_label", "pass"]);
  });
});

describe("get_label_item", () => {
  it("returns the item the task names: steps, rubric, descendants and the instance branch", async () => {
    const text = readFileSync(join(repo, "evals/rubrics/overall.md"), "utf8");
    const item = await get();
    expect(item).toMatchObject({
      taskId: "t_item",
      agent: "builder",
      input: "add slugify",
      result: "slugify added",
      totalSteps: 3,
      rubric: { name: "overall", sha: blobSha(text), text },
      branch: "agent/builder@task@t_item",
    });
    expect(item.steps).toHaveLength(3);
    expect(item.steps[0]).toEqual({
      step: 0,
      tool: "tool:Read",
      args: STEP,
      decision: "allow",
      rule: "r1",
    });
    expect(item.steps[1]).toMatchObject({ step: 1, decision: "deny" });
  });

  it("shows the raw input of a step without file contents or secrets", async () => {
    call("t_item", "tool('Write',write('/b',none))");
    db.prepare(
      "UPDATE audit SET args_json = ? WHERE seq = (SELECT max(seq) FROM audit)",
    ).run(
      JSON.stringify({
        file_path: "/b",
        content: "FILEBODY",
        api_key: "KEYVALUE",
      }),
    );
    const { steps } = await get();
    expect(steps.at(-1).args).toBe(
      '{"file_path":"/b","content":"8 chars","api_key":"[redacted]"}',
    );
  });

  it("lists descendants at every level, without judge and labeller tasks", async () => {
    const { descendants } = await get();
    expect(descendants).toHaveLength(2);
    expect(descendants).toEqual(
      expect.arrayContaining([
        { id: "t_child", agent: "scout", state: "completed" },
        { id: "t_grand", agent: "reviewer", state: "completed" },
      ]),
    );
  });

  it("names the agent's own branch when the item agent is not instantiated", async () => {
    db.prepare("UPDATE tasks SET agent = 'scout' WHERE id = 't_item'").run();
    expect((await get()).branch).toBe("agent/scout");
  });

  it("pages the steps from an offset", async () => {
    const page = await get({ offset: 1 });
    expect(Object.keys(page).sort()).toEqual(
      ["agent", "offset", "steps", "taskId", "totalSteps"].sort(),
    );
    expect(page).toMatchObject({ taskId: "t_item", offset: 1, totalSteps: 3 });
    expect(page.steps.map((s: { step: number }) => s.step)).toEqual([1, 2]);
  });

  it("reads the trace of a descendant", async () => {
    expect(await get({ task_id: "t_child" })).toMatchObject({
      taskId: "t_child",
      agent: "scout",
      input: "add slugify",
      result: "found it",
      totalSteps: 1,
      steps: [{ step: 0 }],
    });
  });

  it.each(["t_parent", "t_other"])(
    "refuses the trace of %s, which is not under the item",
    async (task_id) => {
      expect(await run("GET_LABEL_ITEM", { task_id })).toMatch(/^error: /);
    },
  );

  it("returns the trimmed judge item, with no descendants and no branch", async () => {
    const item = await get({ trimmed: true });
    expect(Object.keys(item).sort()).toEqual(
      ["agent", "input", "result", "rubric", "taskId", "trajectory"].sort(),
    );
    expect(item.trajectory).toHaveLength(3);
  });

  it("refuses a held-out item", async () => {
    evals.evalRuns.create({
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
      startedAt: NOW,
      endedAt: NOW,
      pid: null,
      host: null,
    });
    db.prepare(
      "UPDATE tasks SET requested_by = 'evals:e_h' WHERE id = 't_parent'",
    ).run();
    expect(await run("GET_LABEL_ITEM")).toMatch(/^error: /);
  });

  it("refuses a task whose input names no item", async () => {
    db.prepare("UPDATE tasks SET input = 'label' WHERE id = 't_label'").run();
    expect(await run("GET_LABEL_ITEM")).toMatch(/^error: /);
  });

  it.each([{}, { offset: 1 }, { trimmed: true }])(
    "shows nothing of the judges, the rating or the parent (%j)",
    async (args) => {
      judge(evals, "t_item", "fail", {
        reason: "SECRETREASON",
        model: "SECRETMODEL",
      });
      rate(db, "t_item", "human", "bad");
      db.prepare("UPDATE feedback SET comment = 'RATEDCOMMENT'").run();
      const out = await run("GET_LABEL_ITEM", args);
      expect(out).toContain("t_item");
      expect(out).not.toMatch(
        /SECRETREASON|SECRETMODEL|RATEDCOMMENT|PARENTINPUT|PARENTRESULT/,
      );
    },
  );
});

describe("submit_label", () => {
  it.each([
    ["an unknown verdict", { verdict: "maybe" }],
    ["an empty rationale", { rationale: "" }],
    ["a pass with no evidence", { evidence: [] }],
    ["a fail with evidence missing", { verdict: "fail", evidence: undefined }],
    ["a step past the trace", { evidence: [{ ...STEP_EVIDENCE, step: 99 }] }],
    [
      "a step of the parent",
      { evidence: [{ ...STEP_EVIDENCE, taskId: "t_parent" }] },
    ],
    [
      "a quote the result lacks",
      { evidence: [{ kind: "result", quote: "not there" }] },
    ],
    [
      "file line 0",
      { evidence: [{ kind: "file", path: "a.ts", line: 0, quote: "x" }] },
    ],
    ["an empty quote", { evidence: [{ kind: "result", quote: "" }] }],
  ])("refuses %s and writes nothing", async (_name, over) => {
    job();
    expect(await run("SUBMIT_LABEL", { ...PASS, ...over })).toMatch(/^error: /);
    expect(labelRows()).toEqual([]);
    expect(evals.labelJobs.byTask("t_label")?.state).toBe("working");
  });

  it("writes the label and ends the job of a live item", async () => {
    job();
    expect(JSON.parse(await run("SUBMIT_LABEL", PASS))).toEqual({
      recorded: true,
      ...PASS,
    });
    expect(labelRows()).toEqual([
      expect.objectContaining({
        task_id: "t_item",
        rubric: "overall",
        verdict: "pass",
        by: "eval-labeller",
        split: splitOf("t_item"),
        rubric_sha: SHA,
        model: "opus",
      }),
    ]);
    expect(evals.labelJobs.byTask("t_label")).toMatchObject({
      state: "labelled",
      verdict: "pass",
      rationale: "it works",
      evidence: PASS.evidence,
      model: "opus",
      endedAt: expect.any(String),
    });
  });

  it("ends the job as unsure, with no evidence needed and no label", async () => {
    job();
    const args = { verdict: "unsure", rationale: "cannot tell", evidence: [] };
    expect(JSON.parse(await run("SUBMIT_LABEL", args))).toMatchObject({
      recorded: true,
      verdict: "unsure",
    });
    expect(evals.labelJobs.byTask("t_label")?.state).toBe("unsure");
    expect(labelRows()).toEqual([]);
  });

  it("leaves no label when the job cannot be updated: one transaction", async () => {
    job();
    const broken: SqliteLabelJobRepository = Object.create(repos().labelJobs);
    broken.update = () => {
      throw new Error("disk full");
    };
    labelJobs = broken;
    const out = await run("SUBMIT_LABEL", PASS).catch((e) => `error: ${e}`);
    expect(out).toMatch(/^error: /);
    expect(labelRows()).toEqual([]);
  });

  it("refuses a second answer for a job that ended", async () => {
    job();
    await run("SUBMIT_LABEL", PASS);
    const again = { ...PASS, verdict: "fail" };
    expect(await run("SUBMIT_LABEL", again)).toMatch(/^error: /);
    expect(labelRows()).toEqual([expect.objectContaining({ verdict: "pass" })]);
  });

  it("does not override a human label", async () => {
    judge(evals, "t_item", "pass");
    evals.evalLabels.add({
      id: "l_h",
      taskId: "t_item",
      rubric: "overall",
      verdict: "fail",
      by: "human",
      split: splitOf("t_item"),
      at: NOW,
    });
    job();
    await run("SUBMIT_LABEL", PASS);
    expect(labelRows()).toHaveLength(2);
    expect(evals.evalLabels.list("overall")).toEqual([
      expect.objectContaining({ by: "human", verdict: "fail" }),
    ]);
    const view = builtUseCases().labelling.listLabellingItems.execute(
      new ListLabellingItemsQuery(),
    );
    expect(view.items[0]?.state).toBe("labelled");
  });

  it("echoes a trial's answer without recording it: there is no job", async () => {
    expect(JSON.parse(await run("SUBMIT_LABEL", PASS))).toEqual({
      recorded: false,
      ...PASS,
    });
    expect(labelRows()).toEqual([]);
  });
});
