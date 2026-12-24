// The storage of automatic labelling (version 27, L2 P1): the label columns, the
// jobs table, the settings row and the spend of labelling tasks.
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import {
  EVALS_MIGRATION,
  EVALS_MIGRATION_V27,
} from "../../../src/features/evals/adapters/migration.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";
import type { LabelJob } from "../../../src/features/evals/ports/store.ts";
import { seedTask } from "./label-seed.ts";

type Db = ReturnType<typeof openDatabase>;

let db: Db;
let store: SqliteEvals;

beforeEach(() => {
  db = openDatabase(":memory:");
  store = new SqliteEvals(db);
});
afterEach(() => db.close());

const job = (o: Partial<LabelJob> = {}): LabelJob => ({
  id: "lj_1",
  taskId: "t_a",
  rubric: "overall",
  rubricSha: "sha1",
  attempt: 1,
  labelTaskId: "t_label1",
  state: "working",
  verdict: null,
  rationale: null,
  evidence: [],
  error: null,
  model: null,
  createdAt: "2026-12-24T08:00:00.000Z",
  endedAt: null,
  ...o,
});

describe("evals migration v27", () => {
  it("is version 27", () => {
    expect(EVALS_MIGRATION_V27.version).toBe(27);
  });

  it("keeps an old label with no rubric version and starts with the switch off", () => {
    const old = new Database(":memory:");
    EVALS_MIGRATION.up(old);
    old
      .prepare(
        `INSERT INTO eval_labels (id, task_id, rubric, verdict, by, split, at)
         VALUES ('l1', 't_a', 'overall', 'pass', 'human', 'dev', '2026-12-01T00:00:00.000Z')`,
      )
      .run();
    EVALS_MIGRATION_V27.up(old);
    expect(() => EVALS_MIGRATION_V27.up(old)).not.toThrow();
    const row = old.prepare("SELECT * FROM eval_labels").get() as Record<
      string,
      unknown
    >;
    expect(row.verdict).toBe("pass");
    expect(row.rubric_sha).toBeNull();
    expect(row.model).toBeNull();
    const settings = old.prepare("SELECT * FROM eval_labelling").all();
    expect(settings).toHaveLength(1);
    old.close();
  });

  it("reads an old label back with no sha and no model", () => {
    store.addLabel({
      id: "l1",
      taskId: "t_a",
      rubric: "overall",
      verdict: "pass",
      by: "human",
      split: "dev",
      at: "2026-12-01T00:00:00.000Z",
    });
    expect(store.labels("overall")[0]?.rubricSha).toBeUndefined();
    expect(store.labels("overall")[0]?.model).toBeUndefined();
  });

  it("stores the rubric version and model of an agent label and replaces them on a new label", () => {
    const base = {
      taskId: "t_a",
      rubric: "overall",
      by: "eval-labeller",
      split: "dev" as const,
    };
    store.addLabel({
      ...base,
      id: "l1",
      verdict: "pass",
      at: "2026-12-24T08:00:00.000Z",
      rubricSha: "shaA",
      model: "m1",
    });
    expect(store.labels("overall")).toEqual([
      expect.objectContaining({
        verdict: "pass",
        rubricSha: "shaA",
        model: "m1",
      }),
    ]);
    store.addLabel({
      ...base,
      id: "l2",
      verdict: "fail",
      at: "2026-12-24T09:00:00.000Z",
      rubricSha: "shaB",
      model: "m2",
    });
    expect(store.labels("overall")).toEqual([
      expect.objectContaining({
        verdict: "fail",
        rubricSha: "shaB",
        model: "m2",
      }),
    ]);
  });
});

describe("labelling settings", () => {
  it("starts with the switch off and the defaults", () => {
    expect(store.labellingSettings()).toEqual({
      enabled: false,
      maxRunning: 2,
      dailyUsd: 5,
      taskUsd: 1,
    });
  });

  it("changes only the fields given", () => {
    const next = store.setLabellingSettings({ enabled: true, dailyUsd: 3 });
    expect(next).toEqual({
      enabled: true,
      maxRunning: 2,
      dailyUsd: 3,
      taskUsd: 1,
    });
    expect(store.labellingSettings()).toEqual(next);
  });
});

describe("label jobs", () => {
  it("writes a job and reads it by its labelling task", () => {
    store.insertLabelJob(
      job({
        evidence: [{ kind: "result", quote: "done" }],
        rationale: "ok",
      }),
    );
    expect(store.labelJobByTask("t_label1")).toEqual(
      job({ evidence: [{ kind: "result", quote: "done" }], rationale: "ok" }),
    );
    expect(store.labelJobByTask("t_other")).toBeNull();
  });

  it("lists jobs oldest first", () => {
    store.insertLabelJob(job({ id: "lj_2", labelTaskId: "t_l2", attempt: 2 }));
    store.insertLabelJob(
      job({
        id: "lj_1",
        labelTaskId: "t_l1",
        createdAt: "2026-12-23T08:00:00.000Z",
      }),
    );
    expect(store.labelJobs().map((j) => j.id)).toEqual(["lj_1", "lj_2"]);
  });

  it("updates the state, the answer and the end of a job", () => {
    store.insertLabelJob(job());
    store.updateLabelJob("lj_1", {
      state: "unsure",
      verdict: "unsure",
      rationale: "cannot tell",
      evidence: [{ kind: "file", path: "a.ts", line: 3, quote: "x" }],
      model: "m1",
      endedAt: "2026-12-24T08:05:00.000Z",
    });
    expect(store.labelJobByTask("t_label1")).toEqual(
      job({
        state: "unsure",
        verdict: "unsure",
        rationale: "cannot tell",
        evidence: [{ kind: "file", path: "a.ts", line: 3, quote: "x" }],
        model: "m1",
        endedAt: "2026-12-24T08:05:00.000Z",
      }),
    );
  });

  it("rejects a second job for the same task, rubric, version and attempt and keeps the first", () => {
    store.insertLabelJob(job());
    expect(() =>
      store.insertLabelJob(job({ id: "lj_2", labelTaskId: "t_label2" })),
    ).toThrow();
    expect(store.labelJobs()).toEqual([job()]);
  });

  it("allows attempt 2 and a new rubric version for the same item", () => {
    store.insertLabelJob(job());
    store.insertLabelJob(job({ id: "lj_2", labelTaskId: "t_l2", attempt: 2 }));
    store.insertLabelJob(
      job({ id: "lj_3", labelTaskId: "t_l3", rubricSha: "sha2" }),
    );
    expect(store.labelJobs()).toHaveLength(3);
  });

  it("rejects a state outside the five", () => {
    expect(() =>
      store.insertLabelJob(job({ state: "bogus" as LabelJob["state"] })),
    ).toThrow();
  });
});

describe("labelling spend", () => {
  const taskAt = (id: string, by: string, cost: number, at: string): void => {
    seedTask(db, id, { by, created: at });
    db.prepare("UPDATE tasks SET cost_usd = ? WHERE id = ?").run(cost, id);
  };

  it("sums the cost of labelling tasks since the given time and leaves out other requesters", () => {
    taskAt("t_l1", "evals:label", 0.2, "2026-12-24T01:00:00.000Z");
    taskAt("t_l2", "evals:label", 0.3, "2026-12-24T07:00:00.000Z");
    taskAt("t_l0", "evals:label", 1.0, "2026-12-23T23:00:00.000Z");
    taskAt("t_r1", "evals:run1", 0.7, "2026-12-24T02:00:00.000Z");
    expect(store.labellingSpend("2026-12-24T00:00:00.000Z")).toBeCloseTo(0.5);
  });

  it("is 0 with no labelling task", () => {
    expect(store.labellingSpend("2026-12-24T00:00:00.000Z")).toBe(0);
  });
});
