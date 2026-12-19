// The list_label_queue tool (ADR 0168 §6): read-only for the evals team, counts
// by rubric and the oldest judged items waiting for the human's label. A trial
// of a held-out run is never listed or counted (ADR 0167).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import type { ChainContext } from "../../../src/core/app/chain/types.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";
import { EVALS_TEAM_TOOLS } from "../../../src/features/evals/adapters/team-tools.ts";
import type { RunRecord } from "../../../src/features/evals/ports/store.ts";
import type {
  FeatureAction,
  FeatureTool,
} from "../../../src/features/types.ts";
import { judge, rate, seedTask } from "./label-seed.ts";

type Db = ReturnType<typeof openDatabase>;
let db: Db;
let evals: SqliteEvals;

beforeEach(() => {
  db = openDatabase(":memory:");
  evals = new SqliteEvals(db);
});
afterEach(() => db.close());

const tool = (): FeatureTool => {
  const t = EVALS_TEAM_TOOLS.find((x) => x.name === "list_label_queue");
  if (!t) throw new Error("no tool list_label_queue");
  return t;
};
const actionOf = (args: Record<string, unknown>) => {
  const made = tool().toAction({ id: "c", name: "list_label_queue", args });
  if ("error" in made) throw new Error(made.error);
  return made.action as FeatureAction;
};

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
    spec: { id: "eval-lead" },
    clock: { now: () => Date.parse("2026-12-19T12:00:00.000Z") },
    approvals: { store: { tasks: { get, chain }, evals } },
  } as unknown as ChainContext;
}

const exec = (args: Record<string, unknown> = {}) =>
  tool().execute(
    actionOf(args),
    ctx(),
    { decision: "allow", rule: "eval_read/1" } as never,
    {} as never,
  );

const queue = (args: Record<string, unknown> = {}) =>
  JSON.parse(exec(args)) as {
    total: number;
    byRubric: { rubric: string; count: number; disagreeing: number }[];
    oldest: {
      taskId: string;
      rubric: string;
      verdict: string;
      reason: string | null;
      at: string;
      disagrees: boolean;
    }[];
    error?: string;
  };

const run = (suite: string): RunRecord => ({
  id: "e_1",
  target: "builder",
  suite,
  kind: "regression",
  gitSha: "abc1234",
  dirty: false,
  trials: 1,
  status: "completed",
  costUsd: 0,
  createdBy: "eval-lead",
  startedAt: "2026-12-19T09:00:00.000Z",
  endedAt: "2026-12-19T09:00:00.000Z",
  pid: null,
  host: null,
});

describe("list_label_queue: the call", () => {
  it("is an eval_read of op queue, with no required argument", () => {
    const t = tool();
    expect(t.kind).toBe("eval_read");
    expect(t.term(actionOf({}), {} as never)).toEqual(["eval_read", "queue"]);
  });

  it("takes a whole 'limit' from 1 to 50 and rejects any other", () => {
    for (const limit of [0, -1, 2.5, 51, "5", null]) {
      expect(
        "error" in
          tool().toAction({
            id: "c",
            name: "list_label_queue",
            args: { limit },
          }),
      ).toBe(true);
    }
    expect(
      "error" in
        tool().toAction({
          id: "c",
          name: "list_label_queue",
          args: { limit: 50 },
        }),
    ).toBe(false);
  });
});

describe("list_label_queue: what it returns", () => {
  it("answers an empty queue", () => {
    expect(queue()).toEqual({ total: 0, byRubric: [], oldest: [] });
  });

  it("counts the waiting items by rubric, most first, and lists the oldest", () => {
    for (const id of ["t_1", "t_2", "t_3", "t_4"]) seedTask(db, id);
    judge(evals, "t_1", "pass", { at: "2026-12-19T10:00:00.000Z" });
    judge(evals, "t_2", "fail", { at: "2026-12-18T10:00:00.000Z" });
    judge(evals, "t_3", "pass", { at: "2026-12-17T10:00:00.000Z" });
    judge(evals, "t_3", "fail", {
      rubric: "covers-request",
      at: "2026-12-19T11:00:00.000Z",
    });
    judge(evals, "t_4", "pass", { rubric: "covers-request" });
    const out = queue();
    expect(out.total).toBe(5);
    expect(out.byRubric.map((r) => [r.rubric, r.count])).toEqual([
      ["overall", 3],
      ["covers-request", 2],
    ]);
    expect(out.oldest.map((i) => i.at)).toEqual(
      [...out.oldest.map((i) => i.at)].sort(),
    );
    expect(out.oldest[0]).toMatchObject({ taskId: "t_3", rubric: "overall" });
  });

  it("leaves out an item the human labelled, counts one a rating disagrees with", () => {
    seedTask(db, "t_1");
    seedTask(db, "t_2");
    judge(evals, "t_1", "pass");
    judge(evals, "t_2", "pass");
    rate(db, "t_2", "human", "bad");
    evals.addLabel({
      id: "l_1",
      taskId: "t_1",
      rubric: "overall",
      verdict: "pass",
      by: "human",
      split: "dev",
      at: "2026-12-19T11:00:00.000Z",
    });
    const out = queue();
    expect(out.total).toBe(1);
    expect(out.byRubric).toEqual([
      { rubric: "overall", count: 1, disagreeing: 1 },
    ]);
    expect(out.oldest[0]).toMatchObject({ taskId: "t_2", disagrees: true });
  });

  it("lists at most 'limit' items but counts every one", () => {
    for (let i = 0; i < 6; i++) {
      seedTask(db, `t_${i}`);
      judge(evals, `t_${i}`, "pass", { at: `2026-12-1${i}T10:00:00.000Z` });
    }
    const out = queue({ limit: 2 });
    expect(out.total).toBe(6);
    expect(out.oldest).toHaveLength(2);
    expect(out.oldest.map((i) => i.taskId)).toEqual(["t_0", "t_1"]);
  });

  it("cuts a long reason", () => {
    seedTask(db, "t_1");
    judge(evals, "t_1", "fail", { reason: "r".repeat(5000) });
    const out = queue();
    expect((out.oldest[0]?.reason ?? "").length).toBeLessThan(700);
  });
});

describe("list_label_queue: held-out trials", () => {
  function seedHoldoutTrial() {
    seedTask(db, "t_trial", { by: "evals:e_1" });
    evals.createRun(run("holdout"));
    judge(evals, "t_trial", "fail", { reason: "secret-pattern missing" });
    // A task below the trial is a trial's task too.
    seedTask(db, "t_sub");
    db.prepare(
      "UPDATE tasks SET parent_task_id = 't_trial' WHERE id = 't_sub'",
    ).run();
    judge(evals, "t_sub", "fail", { reason: "secret-pattern again" });
  }

  it("never counts or lists them, nor their reasons", () => {
    seedHoldoutTrial();
    seedTask(db, "t_real");
    judge(evals, "t_real", "pass");
    const text = exec();
    const out = JSON.parse(text);
    expect(out.total).toBe(1);
    expect(out.oldest.map((i: { taskId: string }) => i.taskId)).toEqual([
      "t_real",
    ]);
    expect(text).not.toContain("t_trial");
    expect(text).not.toContain("t_sub");
    expect(text).not.toContain("secret-pattern");
  });

  it("still lists a trial of a regression run", () => {
    seedTask(db, "t_trial", { by: "evals:e_1" });
    evals.createRun(run("regression"));
    judge(evals, "t_trial", "fail");
    expect(queue().total).toBe(1);
  });
});
