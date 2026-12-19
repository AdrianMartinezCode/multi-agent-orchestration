// What the evals team's read tools hand back (ADR 0162 §6, ADR 0167): a held-out
// run shows its totals and nothing of its cases, and get_task_trace reads a task
// the caller did not create, except one an eval run's holdout suite made.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import type { ChainContext } from "../../../src/core/app/chain/types.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";
import { EVALS_TEAM_TOOLS } from "../../../src/features/evals/adapters/team-tools.ts";
import type {
  ResultRecord,
  RunRecord,
} from "../../../src/features/evals/ports/store.ts";
import type {
  FeatureAction,
  FeatureTool,
} from "../../../src/features/types.ts";

const NOW = "2026-12-19T10:00:00.000Z";
type Db = ReturnType<typeof openDatabase>;
let db: Db;
let evals: SqliteEvals;

beforeEach(() => {
  db = openDatabase(":memory:");
  evals = new SqliteEvals(db);
});
afterEach(() => db.close());

const tool = (name: string): FeatureTool => {
  const t = EVALS_TEAM_TOOLS.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};
const actionOf = (name: string, args: Record<string, unknown>) => {
  const made = tool(name).toAction({ id: "c", name, args });
  if ("error" in made) throw new Error(made.error);
  return made.action as FeatureAction;
};

function task(
  id: string,
  o: { requestedBy?: string; parent?: string; result?: string | null } = {},
) {
  db.prepare(
    `INSERT INTO tasks (id, agent, requested_by, parent_task_id, thread, input,
                        state, result, cost_usd, created_at, updated_at)
     VALUES (?, 'builder', ?, ?, ?, 'add slugify', 'completed', ?, 0, ?, ?)`,
  ).run(
    id,
    o.requestedBy ?? "human",
    o.parent ?? null,
    `task:${id}`,
    o.result === undefined ? "done" : o.result,
    NOW,
    NOW,
  );
}

type TaskRow = {
  id: string;
  agent: string;
  thread: string;
  input: string;
  result: string | null;
  requested_by: string;
  parent_task_id: string | null;
};
const row = (id: string) =>
  db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as TaskRow | undefined;

function ctx(): ChainContext {
  const get = (id: string) => {
    const r = row(id);
    return r
      ? {
          id: r.id,
          agent: r.agent,
          thread: r.thread,
          input: r.input,
          requestedBy: r.requested_by,
          ...(r.result !== null && { result: r.result }),
        }
      : null;
  };
  const chain = (id: string) => {
    const out = [];
    for (
      let r = row(id);
      r;
      r = r.parent_task_id ? row(r.parent_task_id) : undefined
    ) {
      out.push(get(r.id));
    }
    return out;
  };
  return {
    spec: { id: "eval-designer" },
    clock: { now: () => Date.parse(NOW) },
    approvals: { store: { tasks: { get, chain }, evals } },
  } as unknown as ChainContext;
}

const run = (o: Partial<RunRecord> = {}): RunRecord => ({
  id: "e_1",
  target: "builder",
  suite: "regression",
  kind: "regression",
  gitSha: "abc1234",
  dirty: false,
  trials: 1,
  status: "completed",
  costUsd: 0.5,
  createdBy: "eval-lead",
  startedAt: NOW,
  endedAt: NOW,
  pid: null,
  host: null,
  ...o,
});

let seq = 0;
const result = (o: Partial<ResultRecord>): ResultRecord => ({
  id: `er_${seq++}`,
  runId: "e_1",
  caseId: "secret-case",
  trial: 1,
  taskId: "t_trial",
  dimension: "success",
  verdict: "pass",
  value: null,
  grader: "code:result_matches",
  reason: "result matches /secret-pattern/i",
  createdAt: NOW,
  judgeModel: null,
  resultHash: null,
  ...o,
});

function seedRun(suite: string) {
  task("t_trial", { requestedBy: "evals:e_1" });
  evals.createRun(run({ suite }));
  evals.addResult(result({}));
  evals.addResult(
    result({
      dimension: "policy",
      grader: "code:policy",
      reason: "no denials",
      value: 0,
    }),
  );
  evals.addResult(
    result({
      dimension: "trial",
      grader: "runner:trial",
      reason: null,
      value: 0.5,
    }),
  );
}

const exec = (name: string, args: Record<string, unknown>) =>
  tool(name).execute(
    actionOf(name, args),
    ctx(),
    { decision: "allow", rule: "eval_read/1" } as never,
    {} as never,
  );

describe("get_eval_run on a held-out run", () => {
  it("shows the run row and totals, with no cases, grades, reasons or task ids", () => {
    seedRun("holdout");
    const text = exec("get_eval_run", { run_id: "e_1" });
    const view = JSON.parse(text);
    expect(view.run).toMatchObject({ id: "e_1", suite: "holdout" });
    expect(view.passAt1).toBe(1);
    expect(view.costUsd).toBe(0.5);
    expect(view.cases).toBeUndefined();
    expect(text).not.toContain("secret-case");
    expect(text).not.toContain("secret-pattern");
    expect(text).not.toContain("t_trial");
  });

  it("still shows every case and reason of a regression run", () => {
    seedRun("regression");
    const text = exec("get_eval_run", { run_id: "e_1" });
    expect(text).toContain("secret-case");
    expect(text).toContain("secret-pattern");
    expect(text).toContain("t_trial");
  });
});

describe("get_task_trace", () => {
  it("is an eval_read of op task, offered like the other reads", () => {
    const t = tool("get_task_trace");
    expect(t.kind).toBe("eval_read");
    expect(
      t.term(actionOf("get_task_trace", { task_id: "t_1" }), {} as never),
    ).toEqual(["eval_read", "task"]);
    expect(
      "error" in t.toAction({ id: "c", name: "get_task_trace", args: {} }),
    ).toBe(true);
  });

  it("returns the input, result and steps of a task the caller did not create", () => {
    task("t_1", { result: "slugify added" });
    db.prepare(
      `INSERT INTO messages (id, thread, from_agent, to_agent, kind, body, hops,
                             status, attempts, created_at, updated_at)
       VALUES ('m_1', 'task:t_1', 'human', 'builder', 'task', 'x', 0, 'done', 1, ?, ?)`,
    ).run(NOW, NOW);
    db.prepare(
      `INSERT INTO audit (agent, action, args_json, decision, rule, message_id,
                          action_term, created_at)
       VALUES ('builder', 'tool:Bash', '{}', 'deny', 'bash_allowed/2', 'm_1', 'x', ?)`,
    ).run(NOW);
    const out = JSON.parse(exec("get_task_trace", { task_id: "t_1" }));
    expect(out).toMatchObject({
      taskId: "t_1",
      agent: "builder",
      input: "add slugify",
      result: "slugify added",
    });
    expect(out.steps).toEqual([
      {
        tool: "tool:Bash",
        args: "x",
        decision: "deny",
        rule: "bash_allowed/2",
      },
    ]);
  });

  it("cuts long input and result", () => {
    task("t_1", { result: "r".repeat(20000) });
    const text = exec("get_task_trace", { task_id: "t_1" });
    expect(text.length).toBeLessThan(24000);
    expect(JSON.parse(text).result).toContain("chars cut");
  });

  it("answers an error for an unknown task", () => {
    expect(exec("get_task_trace", { task_id: "t_nope" })).toBe(
      "error: no task t_nope",
    );
  });

  it("refuses a task of a holdout run, and a subtask under one", () => {
    seedRun("holdout");
    task("t_sub", { requestedBy: "builder", parent: "t_trial" });
    for (const id of ["t_trial", "t_sub"]) {
      const text = exec("get_task_trace", { task_id: id });
      expect(text).toMatch(/^error:.*held-out/);
      expect(text).not.toContain("add slugify");
    }
  });

  it("reads a task of a regression run", () => {
    seedRun("regression");
    expect(
      JSON.parse(exec("get_task_trace", { task_id: "t_trial" })).input,
    ).toBe("add slugify");
  });

  it("takes a whole 'offset' from 0 and rejects any other", () => {
    const t = tool("get_task_trace");
    for (const offset of [-1, 1.5, "3", null]) {
      expect(
        "error" in
          t.toAction({
            id: "c",
            name: "get_task_trace",
            args: { task_id: "t_1", offset },
          }),
      ).toBe(true);
    }
    expect(
      "error" in
        t.toAction({
          id: "c",
          name: "get_task_trace",
          args: { task_id: "t_1", offset: 0 },
        }),
    ).toBe(false);
  });

  it("reads from the offset, and refuses an offset past the end", () => {
    task("t_1");
    for (let i = 0; i < 4; i++) {
      db.prepare(
        `INSERT INTO messages (id, thread, from_agent, to_agent, kind, body, hops,
                               status, attempts, created_at, updated_at)
         VALUES (?, 'task:t_1', 'human', 'builder', 'task', 'x', 0, 'done', 1, ?, ?)`,
      ).run(`m_${i}`, NOW, NOW);
      db.prepare(
        `INSERT INTO audit (agent, action, args_json, decision, rule, message_id,
                            action_term, created_at)
         VALUES ('builder', 'tool:Bash', '{}', 'allow', 'r/1', ?, ?, ?)`,
      ).run(`m_${i}`, `cmd-${i}`, NOW);
    }
    const page = JSON.parse(
      exec("get_task_trace", { task_id: "t_1", offset: 2 }),
    );
    expect(page.totalSteps).toBe(4);
    expect(page.steps).toHaveLength(2);
    expect(exec("get_task_trace", { task_id: "t_1", offset: 9 })).toMatch(
      /^error: offset 9 is past the last step/,
    );
  });

  it("refuses a held-out task with an offset, showing no step", () => {
    seedRun("holdout");
    const text = exec("get_task_trace", { task_id: "t_trial", offset: 1 });
    expect(text).toMatch(/^error:.*held-out/);
    expect(text).not.toContain("add slugify");
  });
});
