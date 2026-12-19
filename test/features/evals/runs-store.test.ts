// What the runner stores and reads (ADR 0162 §6): runs, results, and the counts
// of one trial's task.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";
import type {
  ResultRecord,
  RunRecord,
} from "../../../src/features/evals/ports/store.ts";

type Db = ReturnType<typeof openDatabase>;

let db: Db;
let store: SqliteEvals;
let seq = 0;

beforeEach(() => {
  db = openDatabase(":memory:");
  store = new SqliteEvals(db);
  seq = 0;
});
afterEach(() => db.close());

const NOW = "2026-12-19T10:00:00.000Z";

const run = (o: Partial<RunRecord> = {}): RunRecord => ({
  id: "e_1",
  target: "builder",
  suite: "regression",
  kind: "regression",
  gitSha: "abc1234",
  dirty: true,
  trials: 3,
  status: "running",
  costUsd: 0,
  createdBy: "human",
  startedAt: NOW,
  endedAt: null,
  pid: null,
  host: null,
  ...o,
});

const result = (o: Partial<ResultRecord> = {}): ResultRecord => ({
  id: `er_${seq++}`,
  runId: "e_1",
  caseId: "add-slugify",
  trial: 1,
  taskId: "t_1",
  dimension: "success",
  verdict: "pass",
  value: null,
  grader: "code:state",
  reason: "task completed",
  createdAt: NOW,
  judgeModel: null,
  resultHash: null,
  ...o,
});

describe("runs", () => {
  it("stores a run with its git sha and dirty flag and finishes it", () => {
    store.createRun(run());
    expect(store.getRun("e_1")).toEqual(run());
    store.finishRun("e_1", {
      status: "completed",
      costUsd: 1.25,
      endedAt: "2026-12-19T10:05:00.000Z",
    });
    expect(store.getRun("e_1")).toMatchObject({
      status: "completed",
      costUsd: 1.25,
      endedAt: "2026-12-19T10:05:00.000Z",
      dirty: true,
    });
  });

  it("keeps the ref and the tree a run read its cases from, and has neither for a run of the checkout", () => {
    store.createRun(run({ id: "e_ref", ref: "agent/designer", tree: "t123" }));
    expect(store.getRun("e_ref")).toMatchObject({
      ref: "agent/designer",
      tree: "t123",
    });
    store.createRun(run({ id: "e_plain", tree: "t456" }));
    const plain = store.getRun("e_plain");
    expect(plain?.tree).toBe("t456");
    expect(plain && "ref" in plain).toBe(false);
    expect(store.listRuns().map((r) => r.ref)).toContain("agent/designer");
  });

  it("has no run for an unknown id", () => {
    expect(store.getRun("nope")).toBeNull();
  });
});

describe("results", () => {
  it("stores one row per trial and dimension and reads a run's back in order", () => {
    store.createRun(run());
    store.addResult(result({ trial: 2, dimension: "policy", value: 3 }));
    store.addResult(result({ trial: 1, dimension: "success" }));
    store.addResult(result({ runId: "e_other", dimension: "success" }));
    const rows = store.results("e_1");
    expect(rows.map((r) => [r.trial, r.dimension])).toEqual([
      [1, "success"],
      [2, "policy"],
    ]);
    expect(rows[1]).toMatchObject({ value: 3, verdict: "pass", taskId: "t_1" });
  });
});

describe("taskCounts", () => {
  function task(id: string, o: { agent?: string; parent?: string } = {}) {
    db.prepare(
      `INSERT INTO tasks (id, agent, requested_by, parent_task_id, thread, input,
                          state, cost_usd, created_at, updated_at)
       VALUES (?, ?, 'evals:e_1', ?, ?, 'x', 'completed', 0, ?, ?)`,
    ).run(id, o.agent ?? "builder", o.parent ?? null, `task:${id}`, NOW, NOW);
  }
  function message(taskId: string, to: string, attempts = 1) {
    const id = `m_${seq++}`;
    db.prepare(
      `INSERT INTO messages (id, thread, from_agent, to_agent, kind, body, hops,
                             status, attempts, created_at, updated_at)
       VALUES (?, ?, 'human', ?, 'task', 'x', 0, 'done', ?, ?, ?)`,
    ).run(id, `task:${taskId}`, to, attempts, NOW, NOW);
    return id;
  }
  const audit = (agent: string, decision: string, messageId: string) =>
    db
      .prepare(
        `INSERT INTO audit (agent, action, args_json, decision, rule, message_id, created_at)
         VALUES (?, 'bash', '{}', ?, 'r', ?, ?)`,
      )
      .run(agent, decision, messageId, NOW);
  const turn = (messageId: string, agent: string) =>
    db
      .prepare(
        `INSERT INTO turns (message_id, agent, output_text, tool_calls_json, created_at)
         VALUES (?, ?, 'out', '[]', ?)`,
      )
      .run(messageId, agent, NOW);
  const event = (taskId: string, type: string) =>
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, type, data_json, created_at)
         VALUES (?, ?, ?, '{}', ?)`,
      )
      .run(taskId, seq++, type, NOW);
  const question = (taskId: string) =>
    db
      .prepare(
        `INSERT INTO questions (id, agent, thread, message_id, question, options_json,
                                multiple, status, created_at)
         VALUES (?, 'builder', ?, 'm_q', 'q?', '[]', 0, 'pending', ?)`,
      )
      .run(`q_${seq++}`, `task:${taskId}`, NOW);

  it("counts denials, timeouts, stalls, retries, turns and questions of one task", () => {
    task("t_1");
    task("t_2"); // another task: not counted
    const m = message("t_1", "builder", 2);
    audit("builder", "deny", m);
    audit("builder", "deny", m);
    audit("builder", "allow", m);
    turn(m, "builder");
    message("t_1", "builder", 1);
    event("t_1", "run.timeout");
    event("t_1", "run.stalled");
    event("t_1", "run.stalled");
    question("t_1");
    audit("builder", "deny", message("t_2", "builder"));
    expect(store.taskCounts("t_1", false)).toEqual({
      denials: 2,
      timeouts: 1,
      stalls: 2,
      retries: 1,
      turns: 1,
      questions: 1,
    });
  });

  it("covers the subtasks of a team trial only when asked for the tree", () => {
    task("t_1", { agent: "lead" });
    task("t_2", { agent: "builder", parent: "t_1" });
    audit("builder", "deny", message("t_2", "builder"));
    audit("lead", "deny", message("t_1", "lead"));
    expect(store.taskCounts("t_1", false).denials).toBe(1);
    expect(store.taskCounts("t_1", true).denials).toBe(2);
  });

  it("is all zeros for an unknown task", () => {
    expect(store.taskCounts("nope", true)).toEqual({
      denials: 0,
      timeouts: 0,
      stalls: 0,
      retries: 0,
      turns: 0,
      questions: 0,
    });
  });
});
