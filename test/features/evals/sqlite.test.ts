// The SQL behind scorecards (ADR 0162 §2): the facts the read model counts,
// from a seeded in-memory store.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";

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

const at = (min: number) =>
  new Date(Date.UTC(2026, 11, 7, 10, min)).toISOString();

type TaskSeed = {
  id: string;
  agent?: string;
  parent?: string;
  team?: string;
  state?: string;
  cost?: number;
  created?: string;
  updated?: string;
  by?: string;
};

function task(o: TaskSeed) {
  db.prepare(
    `INSERT INTO tasks (id, agent, requested_by, parent_task_id, thread, input,
                        state, team, cost_usd, created_at, updated_at)
     VALUES (@id, @agent, @by, @parent, @thread, 'do it', @state, @team, @cost,
             @created, @updated)`,
  ).run({
    id: o.id,
    agent: o.agent ?? "builder",
    by: o.by ?? "human",
    parent: o.parent ?? null,
    thread: `th_${o.id}`,
    state: o.state ?? "completed",
    team: o.team ?? null,
    cost: o.cost ?? 0,
    created: o.created ?? at(seq++),
    updated: o.updated ?? at(seq + 30),
  });
}

function message(taskId: string, to: string, attempts = 1, id?: string) {
  const mid = id ?? `m_${taskId}_${to}_${seq++}`;
  db.prepare(
    `INSERT INTO messages (id, thread, from_agent, to_agent, kind, body, hops,
                           status, attempts, created_at, updated_at)
     VALUES (?, ?, 'human', ?, 'task', 'x', 0, 'done', ?, ?, ?)`,
  ).run(mid, `th_${taskId}`, to, attempts, at(0), at(1));
  return mid;
}

// A committed turn: `toolCalls` tool_call steps (built-in and bus calls alike),
// one model_call step, and `busCalls` entries in tool_calls_json (a subset of the steps).
function turn(
  messageId: string,
  agent: string,
  toolCalls: number,
  busCalls = 0,
) {
  db.prepare(
    `INSERT INTO turns (message_id, agent, output_text, tool_calls_json, created_at)
     VALUES (?, ?, 'out', ?, ?)`,
  ).run(
    messageId,
    agent,
    JSON.stringify(Array(busCalls).fill({ n: 1 })),
    at(2),
  );
  const step = db.prepare(
    `INSERT INTO turn_steps (message_id, seq, kind, data_json) VALUES (?, ?, ?, '{}')`,
  );
  step.run(messageId, 0, "model_call");
  for (let i = 0; i < toolCalls; i++) step.run(messageId, i + 1, "tool_call");
}

function audit(agent: string, decision: string, messageId: string | null) {
  db.prepare(
    `INSERT INTO audit (agent, action, args_json, decision, rule, message_id, created_at)
     VALUES (?, 'bash', '{}', ?, 'r', ?, ?)`,
  ).run(agent, decision, messageId, at(3));
}

function event(taskId: string, type: string) {
  db.prepare(
    `INSERT INTO task_events (task_id, seq, type, data_json, created_at)
     VALUES (?, ?, ?, '{}', ?)`,
  ).run(taskId, seq++, type, at(4));
}

function rate(
  taskId: string,
  by: string,
  rating: string,
  updated: string,
  source = "user",
) {
  db.prepare(
    `INSERT INTO feedback (id, task_id, agent, given_by, source, rating,
                           categories_json, status, actions_json, created_at, updated_at)
     VALUES (?, ?, 'builder', ?, ?, ?, '[]', 'noted', '[]', ?, ?)`,
  ).run(`fb_${seq++}`, taskId, by, source, rating, updated, updated);
}

function evalResult(taskId: string) {
  db.prepare(
    `INSERT INTO eval_results (id, case_id, trial, task_id, dimension, verdict, grader, created_at)
     VALUES (?, 'c', 0, ?, 'success', 'pass', 'code:state', ?)`,
  ).run(`er_${seq++}`, taskId, at(5));
}

const agent = (id: string) => ({ kind: "agent", id }) as const;
const team = (id: string) => ({ kind: "team", id }) as const;

describe("scorecardFacts: which tasks", () => {
  it("returns the target agent's tasks, oldest first", () => {
    task({ id: "b2", created: at(10) });
    task({ id: "b1", created: at(5) });
    task({ id: "r1", agent: "reviewer" });
    const rows = store.scorecardFacts(agent("builder"));
    expect(rows.map((r) => r.id)).toEqual(["b1", "b2"]);
    expect(rows[0]).toMatchObject({
      agent: "builder",
      state: "completed",
      createdAt: at(5),
    });
  });

  it("leaves out a task that belongs to an eval run", () => {
    task({ id: "b1" });
    task({ id: "b2" });
    evalResult("b2");
    expect(store.scorecardFacts(agent("builder")).map((r) => r.id)).toEqual([
      "b1",
    ]);
  });

  it("keeps a real task the weekly sample judged", () => {
    task({ id: "b1" });
    db.prepare(
      `INSERT INTO eval_results (id, case_id, trial, task_id, dimension, verdict, grader, created_at)
       VALUES ('er_real', 'real', 0, 'b1', 'overall', 'pass', 'judge:overall@abc', ?)`,
    ).run(at(5));
    expect(store.scorecardFacts(agent("builder")).map((r) => r.id)).toEqual([
      "b1",
    ]);
  });

  it("leaves out a team's whole tree when its root is an eval task", () => {
    task({ id: "R", agent: "lead", team: "dev" });
    task({ id: "C", parent: "R", team: "dev" });
    task({ id: "R2", agent: "lead", team: "dev" });
    evalResult("R");
    expect(store.scorecardFacts(team("dev")).map((r) => r.id)).toEqual(["R2"]);
  });

  it("drops tasks created before since", () => {
    task({ id: "old", created: "2026-11-01T00:00:00.000Z" });
    task({ id: "new", created: "2026-12-07T00:00:00.000Z" });
    const rows = store.scorecardFacts(
      agent("builder"),
      "2026-12-01T00:00:00.000Z",
    );
    expect(rows.map((r) => r.id)).toEqual(["new"]);
  });
});

describe("the weekly sample: sampleTasks and sampledGrades", () => {
  const realRow = (
    id: string,
    taskId: string,
    grader: string,
    verdict: string,
    min: number,
  ) =>
    db
      .prepare(
        `INSERT INTO eval_results (id, case_id, trial, task_id, dimension, verdict, grader, created_at, judge_model)
         VALUES (?, 'real', 0, ?, 'overall', ?, ?, ?, 'groq-oss')`,
      )
      .run(id, taskId, verdict, grader, at(min));

  it("lists completed tasks not requested by a run and not the judge's, with whether they are rated", () => {
    task({ id: "ok" });
    task({ id: "rated" });
    rate("rated", "human", "good", at(3));
    task({ id: "open", state: "working" });
    task({ id: "trial", by: "evals:e_1" });
    task({ id: "j", agent: "eval-judge" });
    task({ id: "old", created: "2026-11-01T00:00:00.000Z" });
    const rows = store.sampleTasks("2026-12-01T00:00:00.000Z");
    expect(rows.map((r) => [r.id, r.rated])).toEqual([
      ["ok", false],
      ["rated", true],
    ]);
    expect(store.sampleTasks("2026-12-01T00:00:00.000Z", "reviewer")).toEqual(
      [],
    );
  });

  it("reads the latest judge row of a real task, by scope", () => {
    task({ id: "b1" });
    task({ id: "r1", agent: "reviewer" });
    realRow("er_1", "b1", "judge:overall@aaa", "unknown", 5);
    realRow("er_2", "b1", "judge:overall@aaa", "pass", 6);
    realRow("er_3", "r1", "judge:overall@aaa", "fail", 6);
    expect(
      store
        .sampledGrades({ kind: "agent", id: "builder" })
        .map((g) => [g.taskId, g.dimension, g.verdict, g.judgeModel]),
    ).toEqual([["b1", "overall", "pass", "groq-oss"]]);
  });

  it("lists the judge rows of real tasks, oldest first, without run or code grader rows", () => {
    // Inserted out of time order; z and a share a time, so insertion decides.
    realRow("er_late", "b1", "judge:overall@bbb", "fail", 9);
    realRow("er_z", "b1", "judge:overall@aaa", "unknown", 5);
    realRow("er_a", "b2", "judge:sources@aaa", "pass", 5);
    realRow("er_code", "b1", "code:state", "pass", 6);
    store.addResult({
      id: "er_run",
      runId: "e_1",
      caseId: "c",
      trial: 0,
      taskId: "b3",
      dimension: "overall",
      verdict: "pass",
      value: null,
      grader: "judge:overall@aaa",
      reason: "",
      createdAt: at(7),
      judgeModel: "groq-oss",
      resultHash: null,
    });
    expect(store.realJudgeRows()).toEqual([
      {
        taskId: "b1",
        dimension: "overall",
        grader: "judge:overall@aaa",
        verdict: "unknown",
      },
      {
        taskId: "b2",
        dimension: "overall",
        grader: "judge:sources@aaa",
        verdict: "pass",
      },
      {
        taskId: "b1",
        dimension: "overall",
        grader: "judge:overall@bbb",
        verdict: "fail",
      },
    ]);
  });
});

describe("scorecardFacts: policy", () => {
  it("counts a deny, a stall and a retried message as 1, 0, 1, 1", () => {
    task({ id: "t1" });
    const m1 = message("t1", "builder", 2);
    message("t1", "builder", 1);
    audit("builder", "deny", m1);
    audit("builder", "allow", m1);
    // Not this agent, and not this thread: neither counts.
    audit("reviewer", "deny", m1);
    task({ id: "t2" });
    audit("builder", "deny", message("t2", "builder"));
    event("t1", "run.stalled");
    const [t1] = store
      .scorecardFacts(agent("builder"))
      .filter((r) => r.id === "t1");
    expect(t1).toMatchObject({
      denials: 1,
      timeouts: 0,
      stalls: 1,
      retries: 1,
    });
  });

  it("counts timeouts apart from stalls", () => {
    task({ id: "t1" });
    event("t1", "run.timeout");
    event("t1", "run.timeout");
    event("t1", "task.created");
    const [t1] = store.scorecardFacts(agent("builder"));
    expect(t1).toMatchObject({ timeouts: 2, stalls: 0 });
  });

  it("a message to another agent in the thread is not a retry", () => {
    task({ id: "t1" });
    message("t1", "reviewer", 3);
    const [t1] = store.scorecardFacts(agent("builder"));
    expect(t1?.retries).toBe(0);
  });
});

describe("scorecardFacts: rating", () => {
  it("takes the requester's rating over another giver's", () => {
    task({ id: "t1", by: "human" });
    rate("t1", "external:bot", "good", at(20));
    rate("t1", "human", "bad", at(10));
    expect(store.scorecardFacts(agent("builder"))[0]?.rating).toBe("bad");
  });

  it("takes the latest rating when the requester gave none", () => {
    task({ id: "t1", by: "lead" });
    rate("t1", "external:a", "good", at(10));
    rate("t1", "external:b", "mixed", at(20));
    expect(store.scorecardFacts(agent("builder"))[0]?.rating).toBe("mixed");
  });

  it("is null for an unrated task", () => {
    task({ id: "t1" });
    expect(store.scorecardFacts(agent("builder"))[0]?.rating).toBeNull();
  });

  it("does not read a reaction as a rating, even the requester's (ADR 0172)", () => {
    task({ id: "t1", by: "external:cc" });
    task({ id: "t2", by: "external:cc" });
    rate("t1", "external:cc", "good", at(10), "reaction");
    rate("t2", "external:cc", "good", at(10), "reaction");
    rate("t2", "external:other", "bad", at(20), "user");
    const facts = store.scorecardFacts(agent("builder"));
    expect(facts.find((f) => f.id === "t1")?.rating).toBeNull();
    expect(facts.find((f) => f.id === "t2")?.rating).toBe("bad");
  });

  it("reads a reaction as the automatic rating, only when no explicit rating exists", () => {
    task({ id: "t1" });
    task({ id: "t2" });
    task({ id: "t3" });
    rate("t1", "external:cc", "mixed", at(10), "reaction");
    rate("t2", "external:cc", "good", at(10), "reaction");
    rate("t2", "human", "bad", at(20), "user");
    const facts = store.scorecardFacts(agent("builder"));
    const of = (id: string) => facts.find((f) => f.id === id);
    expect(of("t1")).toMatchObject({ rating: null, autoRating: "mixed" });
    expect(of("t2")).toMatchObject({ rating: "bad", autoRating: null });
    expect(of("t3")).toMatchObject({ rating: null, autoRating: null });
  });
});

describe("scorecardFacts: a team's trees", () => {
  // R (6 in total, rolled up) -> C (3) -> G (1).
  function tree() {
    task({ id: "R", agent: "lead", team: "dev", cost: 6, created: at(0) });
    task({ id: "C", agent: "builder", parent: "R", team: "dev", cost: 3 });
    task({ id: "G", agent: "builder", parent: "C", team: "dev", cost: 1 });
  }

  it("has the root as its only unit, with depths 0, 1 and 2", () => {
    tree();
    const rows = store.scorecardFacts(team("dev"));
    expect(rows.map((r) => r.id)).toEqual(["R"]);
    expect(rows[0]).toMatchObject({
      treeSize: 3,
      depthSum: 3,
      maxDepth: 2,
      rework: 1, // builder was tasked twice in the tree
    });
  });

  it("takes the cost of the root only", () => {
    tree();
    expect(store.scorecardFacts(team("dev"))[0]?.costUsd).toBe(6);
  });

  it("makes a task a root when its parent belongs to another team", () => {
    task({ id: "R", agent: "lead", team: "dev" });
    task({ id: "X", agent: "ml-lead", parent: "R", team: "ml" });
    task({ id: "Y", agent: "builder", parent: "X", team: "ml" });
    expect(store.scorecardFacts(team("dev")).map((r) => r.id)).toEqual(["R"]);
    expect(store.scorecardFacts(team("ml")).map((r) => r.id)).toEqual(["X"]);
    // The tree of R still holds the other team's tasks.
    expect(store.scorecardFacts(team("dev"))[0]?.treeSize).toBe(3);
  });

  it("passes only when every task in the tree is clean", () => {
    tree();
    audit("builder", "deny", message("G", "builder"));
    const [r] = store.scorecardFacts(team("dev"));
    expect(r?.denials).toBe(1);
  });

  it("counts turns and tool calls over the tree's threads, agent by agent", () => {
    tree();
    turn(message("R", "lead"), "lead", 2);
    turn(message("C", "builder"), "builder", 3);
    turn(message("G", "builder"), "builder", 0);
    // A turn by another agent in G's thread is not G's.
    turn(message("G", "reviewer"), "reviewer", 9);
    const [r] = store.scorecardFacts(team("dev"));
    expect(r).toMatchObject({ turns: 3, toolCalls: 5 });
  });

  it("counts built-in tool calls once, not only the bus calls", () => {
    tree();
    // 30 built-in calls and one bus call: the bus call is in both places.
    turn(message("G", "builder"), "builder", 31, 1);
    turn(message("C", "builder"), "builder", 4, 1);
    const [r] = store.scorecardFacts(team("dev"));
    expect(r).toMatchObject({ turns: 2, toolCalls: 35 });
  });

  it("counts questions and approvals asked in the tree's threads", () => {
    tree();
    const q = db.prepare(
      `INSERT INTO questions (id, agent, thread, message_id, question, options_json,
                              multiple, status, created_at)
       VALUES (?, 'builder', ?, 'm', 'q?', '[]', 0, 'pending', ?)`,
    );
    q.run("q1", "th_C", at(1));
    q.run("q2", "th_G", at(2));
    q.run("q3", "th_elsewhere", at(3));
    db.prepare(
      `INSERT INTO approvals (id, agent, thread, message_id, action, args_json, key,
                              rule, status, created_at)
       VALUES ('a1', 'builder', 'th_R', 'm', 'bash', '{}', 'k', 'r', 'approved', ?)`,
    ).run(at(1));
    const [r] = store.scorecardFacts(team("dev"));
    expect(r).toMatchObject({ questions: 2, approvals: 1 });
  });
});

describe("scorecardFacts: an agent's own tree", () => {
  it("measures policy on the task but collaboration on its descendants", () => {
    task({ id: "L", agent: "lead", cost: 4 });
    task({ id: "B", agent: "builder", parent: "L", cost: 2 });
    audit("builder", "deny", message("B", "builder"));
    const [l] = store.scorecardFacts(agent("lead"));
    expect(l).toMatchObject({
      denials: 0,
      treeSize: 2,
      depthSum: 1,
      maxDepth: 1,
      rework: 0,
      costUsd: 4,
    });
  });
});

describe("scorecardFacts: the verifier's word on the first try", () => {
  const P = "P";
  function loop() {
    task({ id: P, agent: "lead", created: at(0) });
    task({ id: "T1", agent: "builder", parent: P, created: at(1) });
    task({ id: "V1", agent: "verifier", parent: P, created: at(2) });
    task({ id: "T2", agent: "builder", parent: P, created: at(3) });
    task({ id: "V2", agent: "verifier", parent: P, created: at(4) });
    db.prepare("UPDATE tasks SET result = ? WHERE id = ?").run(
      "Verdict: pass",
      "V1",
    );
    db.prepare("UPDATE tasks SET result = ? WHERE id = ?").run(
      "Verdict: fail\n- [blocking] x",
      "V2",
    );
  }

  it("gives the first task of the agent under a parent its next verifier's result", () => {
    loop();
    const rows = store.scorecardFacts(agent("builder"));
    const t1 = rows.find((r) => r.id === "T1");
    const t2 = rows.find((r) => r.id === "T2");
    expect(t1?.check).toEqual({ state: "completed", result: "Verdict: pass" });
    // The rework is not a first try.
    expect(t2?.check).toBeNull();
  });

  it("is null without a verifier sibling after the task, or while it runs", () => {
    task({ id: P, agent: "lead" });
    task({ id: "V0", agent: "verifier", parent: P, created: at(0) });
    task({ id: "T1", agent: "builder", parent: P, created: at(1) });
    expect(store.scorecardFacts(agent("builder"))[0]?.check).toBeNull();
    task({
      id: "V1",
      agent: "reviewer",
      parent: P,
      state: "working",
      created: at(2),
    });
    expect(store.scorecardFacts(agent("builder"))[0]?.check).toBeNull();
  });

  it("is null for a task without a parent and for the checkers themselves", () => {
    loop();
    task({ id: "solo", agent: "builder" });
    const solo = store
      .scorecardFacts(agent("builder"))
      .find((r) => r.id === "solo");
    expect(solo?.check).toBeNull();
    for (const r of store.scorecardFacts(agent("verifier"))) {
      expect(r.check).toBeNull();
    }
  });
});
