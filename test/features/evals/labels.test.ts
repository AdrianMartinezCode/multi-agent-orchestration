// Labels, the label queue and calibration rows over the store (ADR 0162 §5), and
// the `evals label` and `evals calibration` commands on top of them.
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { SqliteDecisionReader } from "../../../src/adapters/out/sqlite/sqlite-decision.reader.ts";
import { systemIds } from "../../../src/adapters/out/system/ids.ts";
import { sqliteEvalsRepository } from "../../../src/features/evals/adapters/out/sqlite/evals-repositories.ts";
import { RecordLabelCommand } from "../../../src/features/evals/commands/record-label/record-label.command.ts";
import { RecordLabelUseCase } from "../../../src/features/evals/commands/record-label/record-label.use-case.ts";
import { LabelError } from "../../../src/features/evals/domain/errors/label.error.ts";
import { splitOf } from "../../../src/features/evals/domain/model/judge.ts";
import type { EvalsRepository } from "../../../src/features/evals/ports/out/evals.repository.ts";
import type { RubricRepository } from "../../../src/features/evals/ports/out/rubric.repository.ts";
import { GetCalibrationQuery } from "../../../src/features/evals/queries/get-calibration/get-calibration.query.ts";
import { GetCalibrationUseCase } from "../../../src/features/evals/queries/get-calibration/get-calibration.use-case.ts";
import { ListLabelQueueQuery } from "../../../src/features/evals/queries/list-label-queue/list-label-queue.query.ts";
import { ListLabelQueueUseCase } from "../../../src/features/evals/queries/list-label-queue/list-label-queue.use-case.ts";
import { main } from "../../../src/main/cli-main.ts";
import { systemClock } from "../../clock.ts";
import { DEFINITIONS } from "../../definitions.ts";
import { idsIn, judge, MODEL, rate, SHA, seedTask } from "./label-seed.ts";

type Db = ReturnType<typeof openDatabase>;
type LabelDeps = {
  store: EvalsRepository;
  ids: typeof systemIds;
  clock: typeof systemClock;
  hasRubric: (name: string) => boolean;
};

const repos = () => sqliteEvalsRepository(db, new SqliteDecisionReader(db));

const recordLabel = (
  d: LabelDeps,
  l: {
    taskId: string;
    rubric: string;
    verdict: "pass" | "fail";
    by: string;
  },
) =>
  new RecordLabelUseCase(
    repos().evalLabels,
    {
      find: (name: string) => (d.hasRubric(name) ? { name } : null),
    } as unknown as RubricRepository,
    repos().evalTasks,
    d.ids,
    d.clock,
  ).execute(new RecordLabelCommand(l.taskId, l.rubric, l.verdict, l.by));

const labelQueue = (_d: LabelDeps, limit?: number) =>
  new ListLabelQueueUseCase(
    repos().evalLabels,
    repos().judgedItems,
    repos().evalTasks,
  ).execute(new ListLabelQueueQuery(limit));

const calibrationRows = (rubric?: string) =>
  new GetCalibrationUseCase(repos().evalLabels, repos().judgedItems).execute(
    new GetCalibrationQuery(rubric),
  );

let db: Db;
let store: EvalsRepository;
let deps: LabelDeps;

beforeEach(() => {
  db = openDatabase(":memory:");
  store = sqliteEvalsRepository(db, new SqliteDecisionReader(db));
  deps = {
    store,
    ids: systemIds,
    clock: systemClock,
    hasRubric: (name) => ["overall", "covers-request"].includes(name),
  };
});
afterEach(() => db.close());

const label = (
  taskId: string,
  verdict: "pass" | "fail",
  by: string,
  at: string,
  rubric = "overall",
) =>
  store.evalLabels.add({
    id: `l_${taskId}_${rubric}_${by}`,
    taskId,
    rubric,
    verdict,
    by,
    split: splitOf(taskId),
    at,
  });

describe("labels from feedback", () => {
  it("given a task rated good and no label, then overall has one pass by the rater", () => {
    seedTask(db, "t_a");
    rate(db, "t_a", "alice", "good");
    expect(store.evalLabels.list("overall")).toEqual([
      {
        taskId: "t_a",
        rubric: "overall",
        verdict: "pass",
        by: "feedback:alice",
        split: splitOf("t_a"),
        at: "2026-12-19T09:00:00.000Z",
      },
    ]);
  });

  it("given a task rated bad, then the label is a fail", () => {
    seedTask(db, "t_a");
    rate(db, "t_a", "alice", "bad");
    expect(store.evalLabels.list("overall").map((l) => l.verdict)).toEqual([
      "fail",
    ]);
  });

  it("given a task rated mixed, then it has no label", () => {
    seedTask(db, "t_a");
    rate(db, "t_a", "alice", "mixed");
    expect(store.evalLabels.list("overall")).toEqual([]);
  });

  it("reads the rating the scorecard reads: the requester's, else the latest", () => {
    seedTask(db, "t_a", { by: "alice" });
    rate(db, "t_a", "alice", "bad", "2026-12-19T09:00:00.000Z");
    rate(db, "t_a", "bob", "good", "2026-12-19T09:30:00.000Z");
    expect(store.evalTasks.rating("t_a")).toBe("bad");
    expect(store.evalLabels.list("overall")[0]).toMatchObject({
      verdict: "fail",
      by: "feedback:alice",
    });
    expect(store.evalTasks.rating("t_none")).toBeNull();
  });

  it("makes a label of a user rating only, not of a model or reaction one (ADR 0172)", () => {
    for (const id of ["t_u", "t_m", "t_r"]) seedTask(db, id);
    const at = "2026-12-19T09:00:00.000Z";
    rate(db, "t_u", "alice", "good", at, "user");
    rate(db, "t_m", "alice", "bad", at, "model");
    rate(db, "t_r", "external:cc", "good", at, "reaction");
    expect(store.evalLabels.list("overall").map((l) => l.taskId)).toEqual([
      "t_u",
    ]);
  });

  it("takes the user rating for the label when a task has a reaction too", () => {
    seedTask(db, "t_a", { by: "external:cc" });
    rate(
      db,
      "t_a",
      "external:cc",
      "good",
      "2026-12-19T09:00:00.000Z",
      "reaction",
    );
    rate(db, "t_a", "alice", "bad", "2026-12-19T08:30:00.000Z", "user");
    expect(store.evalLabels.list("overall")[0]).toMatchObject({
      verdict: "fail",
      by: "feedback:alice",
    });
  });

  it("reads taskRating from explicit ratings: a reaction alone is no rating", () => {
    seedTask(db, "t_a");
    seedTask(db, "t_b");
    rate(
      db,
      "t_a",
      "external:cc",
      "good",
      "2026-12-19T09:00:00.000Z",
      "reaction",
    );
    rate(db, "t_b", "alice", "bad", "2026-12-19T09:00:00.000Z", "model");
    expect(store.evalTasks.rating("t_a")).toBeNull();
    expect(store.evalTasks.rating("t_b")).toBe("bad");
  });

  it("is a label for overall only, never for another rubric", () => {
    seedTask(db, "t_a");
    rate(db, "t_a", "alice", "good");
    expect(store.evalLabels.list("covers-request")).toEqual([]);
  });

  it("is read at query time: a changed rating changes the label", () => {
    seedTask(db, "t_a");
    rate(db, "t_a", "alice", "good", "2026-12-19T09:00:00.000Z");
    expect(store.evalLabels.list("overall")[0]?.verdict).toBe("pass");
    db.prepare(
      "UPDATE feedback SET rating = 'bad' WHERE task_id = 't_a'",
    ).run();
    expect(store.evalLabels.list("overall")[0]?.verdict).toBe("fail");
    expect(store.evalLabels.list().length).toBe(1);
  });
});

describe("resolving a label", () => {
  it("given feedback bad and a human pass label, then the label is pass (human wins)", () => {
    seedTask(db, "t_a");
    rate(db, "t_a", "alice", "bad");
    label("t_a", "pass", "human", "2026-12-19T11:00:00.000Z");
    const found = store.evalLabels.list("overall");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ verdict: "pass", by: "human" });
  });

  it("a human label beats a later label of another labeller", () => {
    seedTask(db, "t_a");
    label("t_a", "pass", "human", "2026-12-19T10:00:00.000Z");
    label("t_a", "fail", "eval-auditor", "2026-12-19T12:00:00.000Z");
    expect(store.evalLabels.list("overall")[0]).toMatchObject({
      verdict: "pass",
      by: "human",
    });
  });

  it("without a human label the latest label wins, and a label beats feedback", () => {
    seedTask(db, "t_a");
    rate(db, "t_a", "alice", "good");
    label("t_a", "pass", "x", "2026-12-19T10:00:00.000Z");
    label("t_a", "fail", "y", "2026-12-19T12:00:00.000Z");
    expect(store.evalLabels.list("overall")[0]).toMatchObject({
      verdict: "fail",
      by: "y",
    });
  });

  it("a second label by the same labeller replaces the first", () => {
    seedTask(db, "t_a");
    label("t_a", "pass", "human", "2026-12-19T10:00:00.000Z");
    label("t_a", "fail", "human", "2026-12-19T11:00:00.000Z");
    const found = store.evalLabels.list("overall");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      verdict: "fail",
      at: "2026-12-19T11:00:00.000Z",
    });
  });

  it("takes the split from the task id, not from the stored row", () => {
    const [id] = idsIn("dev", 1);
    seedTask(db, id as string);
    db.prepare(
      `INSERT INTO eval_labels (id, task_id, rubric, verdict, by, split, at)
       VALUES ('l_x', ?, 'overall', 'pass', 'human', 'train', '2026-12-19T10:00:00.000Z')`,
    ).run(id);
    expect(store.evalLabels.list("overall")[0]?.split).toBe("dev");
  });

  it("without a rubric returns the labels of every rubric", () => {
    seedTask(db, "t_a");
    label("t_a", "pass", "human", "2026-12-19T10:00:00.000Z", "overall");
    label("t_a", "fail", "human", "2026-12-19T10:00:00.000Z", "covers-request");
    expect(
      store.evalLabels
        .list()
        .map((l) => l.rubric)
        .sort(),
    ).toEqual(["covers-request", "overall"]);
    expect(store.evalLabels.list("covers-request")).toHaveLength(1);
  });
});

describe("judged items", () => {
  it("keeps the latest judge row per task, rubric, sha and model", () => {
    seedTask(db, "t_a");
    judge(store, "t_a", "pass", { at: "2026-12-19T10:00:00.000Z" });
    judge(store, "t_a", "fail", {
      at: "2026-12-19T11:00:00.000Z",
      reason: "later",
    });
    judge(store, "t_a", "pass", { sha: "b".repeat(40) });
    judge(store, "t_a", "pass", { model: "other" });
    const items = store.judgedItems.items({});
    expect(items).toHaveLength(3);
    const same = items.find(
      (i) => i.rubricSha === SHA && i.judgeModel === MODEL,
    );
    expect(same).toMatchObject({
      taskId: "t_a",
      agent: "builder",
      rubric: "overall",
      verdict: "fail",
      reason: "later",
      at: "2026-12-19T11:00:00.000Z",
    });
  });

  it("ignores code and runner grades, and filters by rubric and task", () => {
    seedTask(db, "t_a");
    seedTask(db, "t_b");
    judge(store, "t_a", "pass");
    judge(store, "t_a", "pass", { rubric: "covers-request" });
    judge(store, "t_b", "fail");
    store.evalRuns.addResult({
      id: "er_code",
      runId: null,
      caseId: "c",
      trial: 0,
      taskId: "t_a",
      dimension: "success",
      verdict: "pass",
      value: null,
      grader: "code:state",
      reason: null,
      createdAt: "2026-12-19T10:00:00.000Z",
      judgeModel: null,
      resultHash: null,
    });
    expect(store.judgedItems.items({})).toHaveLength(3);
    expect(store.judgedItems.items({ rubric: "overall" })).toHaveLength(2);
    expect(store.judgedItems.items({ taskId: "t_b" })).toHaveLength(1);
    expect(
      store.judgedItems.items({ rubric: "covers-request", taskId: "t_a" }),
    ).toHaveLength(1);
  });
});

describe("recordLabel", () => {
  it("writes a label and answers with the split of the task", () => {
    const [id] = idsIn("dev", 1);
    seedTask(db, id as string);
    expect(
      recordLabel(deps, {
        taskId: id as string,
        rubric: "overall",
        verdict: "fail",
        by: "human",
      }),
    ).toEqual({ split: "dev" });
    expect(store.evalLabels.list("overall")[0]).toMatchObject({
      taskId: id,
      verdict: "fail",
      by: "human",
      split: "dev",
    });
  });

  it("refuses an unknown rubric and an unknown task, naming the field", () => {
    seedTask(db, "t_a");
    const bad = (o: { taskId: string; rubric: string }) =>
      recordLabel(deps, { ...o, verdict: "pass", by: "human" });
    expect(() => bad({ taskId: "t_a", rubric: "nope" })).toThrow(LabelError);
    try {
      bad({ taskId: "t_a", rubric: "nope" });
    } catch (e) {
      expect((e as LabelError).field).toBe("rubric");
    }
    try {
      bad({ taskId: "t_none", rubric: "overall" });
    } catch (e) {
      expect((e as LabelError).field).toBe("task_id");
    }
    expect(store.evalLabels.list()).toEqual([]);
  });
});

describe("the label queue", () => {
  it("puts an item where judge and feedback disagree first, newest first after", () => {
    for (const id of ["t_old", "t_new", "t_dis"]) seedTask(db, id);
    judge(store, "t_old", "pass", { at: "2026-12-19T10:00:00.000Z" });
    judge(store, "t_new", "pass", { at: "2026-12-19T12:00:00.000Z" });
    judge(store, "t_dis", "fail", { at: "2026-12-19T08:00:00.000Z" });
    rate(db, "t_dis", "alice", "good");
    rate(db, "t_new", "alice", "good");
    const queue = labelQueue(deps);
    expect(queue.map((q) => q.taskId)).toEqual(["t_dis", "t_new", "t_old"]);
    expect(queue[0]).toMatchObject({
      agent: "builder",
      rubric: "overall",
      rubricSha: SHA,
      judgeModel: MODEL,
      verdict: "fail",
      feedback: "good",
      disagrees: true,
    });
    expect(queue[1]).toMatchObject({ feedback: "good", disagrees: false });
    expect(queue[2]).toMatchObject({ feedback: null, disagrees: false });
  });

  it("counts feedback bad against a pass as a disagreement, and mixed as none", () => {
    for (const id of ["t_a", "t_b", "t_c"]) seedTask(db, id);
    judge(store, "t_a", "pass", { at: "2026-12-19T09:00:00.000Z" });
    judge(store, "t_b", "pass", { at: "2026-12-19T10:00:00.000Z" });
    judge(store, "t_c", "pass", { at: "2026-12-19T11:00:00.000Z" });
    rate(db, "t_a", "alice", "bad");
    rate(db, "t_b", "alice", "mixed");
    const queue = labelQueue(deps);
    expect(queue.map((q) => q.taskId)).toEqual(["t_a", "t_c", "t_b"]);
    expect(queue.map((q) => q.disagrees)).toEqual([true, false, false]);
  });

  it("leaves out items with a human label, but not those with only feedback or another labeller", () => {
    for (const id of ["t_h", "t_f", "t_o"]) seedTask(db, id);
    for (const id of ["t_h", "t_f", "t_o"]) judge(store, id, "pass");
    label("t_h", "pass", "human", "2026-12-19T10:00:00.000Z");
    rate(db, "t_f", "alice", "good");
    label("t_o", "pass", "eval-auditor", "2026-12-19T10:00:00.000Z");
    expect(
      labelQueue(deps)
        .map((q) => q.taskId)
        .sort(),
    ).toEqual(["t_f", "t_o"]);
  });

  it("a human label on one rubric leaves the same task in the queue for another", () => {
    seedTask(db, "t_a");
    judge(store, "t_a", "pass");
    judge(store, "t_a", "pass", { rubric: "covers-request" });
    label("t_a", "pass", "human", "2026-12-19T10:00:00.000Z", "overall");
    expect(labelQueue(deps).map((q) => q.rubric)).toEqual(["covers-request"]);
  });

  it("stops at the limit, 50 by default", () => {
    for (let i = 0; i < 60; i++) {
      seedTask(db, `t_${i}`);
      judge(store, `t_${i}`, "pass");
    }
    expect(labelQueue(deps)).toHaveLength(50);
    expect(labelQueue(deps, 5)).toHaveLength(5);
  });
});

describe("calibration rows", () => {
  it("given 20 dev pairs, then the row has n 20 and the flag, per rubric version and model", () => {
    const dev = idsIn("dev", 20);
    for (const [i, id] of dev.entries()) {
      seedTask(db, id);
      // 10 real passes and 10 real failures, the judge right on all of them.
      const real = i < 10 ? "pass" : "fail";
      label(id, real, "human", "2026-12-19T10:00:00.000Z");
      judge(store, id, real);
    }
    const rows = calibrationRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      rubric: "overall",
      rubricSha: SHA,
      judgeModel: MODEL,
      n: 20,
      tp: 10,
      tn: 10,
      tpr: 1,
      tnr: 1,
      calibrated: true,
      reason: null,
    });
  });

  it("counts only the dev split, and labels from feedback too", () => {
    const [d1, d2] = idsIn("dev", 2) as [string, string];
    const [tr] = idsIn("train", 1) as [string];
    const [te] = idsIn("test", 1) as [string];
    for (const id of [d1, d2, tr, te]) {
      seedTask(db, id);
      judge(store, id, "pass");
    }
    label(d1, "pass", "human", "2026-12-19T10:00:00.000Z");
    rate(db, d2, "alice", "bad");
    label(tr, "pass", "human", "2026-12-19T10:00:00.000Z");
    label(te, "pass", "human", "2026-12-19T10:00:00.000Z");
    expect(calibrationRows()[0]).toMatchObject({ n: 2, tp: 1, fp: 1 });
  });

  it("gives a version with judged items and no labels an uncalibrated row, and splits versions and models", () => {
    seedTask(db, "t_a");
    judge(store, "t_a", "pass");
    judge(store, "t_a", "pass", { sha: "b".repeat(40) });
    judge(store, "t_a", "pass", { model: "other" });
    const rows = calibrationRows();
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect(r).toMatchObject({ n: 0, calibrated: false, reason: "n < 20" });
    }
  });

  it("does not count an unknown verdict in n", () => {
    const [id] = idsIn("dev", 1) as [string];
    seedTask(db, id);
    label(id, "pass", "human", "2026-12-19T10:00:00.000Z");
    judge(store, id, "unknown");
    expect(calibrationRows()[0]).toMatchObject({ n: 0, unknown: 1 });
  });

  it("narrows to one rubric", () => {
    seedTask(db, "t_a");
    judge(store, "t_a", "pass");
    judge(store, "t_a", "pass", { rubric: "covers-request" });
    expect(calibrationRows("covers-request").map((r) => r.rubric)).toEqual([
      "covers-request",
    ]);
  });
});

describe("cli evals label and calibration", () => {
  let root: string;
  let cliRoot: string;

  beforeEach(() => {
    cliRoot = mkdtempSync(join(tmpdir(), "evals-labels-cli-"));
    root = cliRoot;
    mkdirSync(join(root, "agents", "a"), { recursive: true });
    mkdirSync(join(root, "evals", "rubrics"), { recursive: true });
    writeFileSync(
      join(root, "agents", "a", "agent.md"),
      "---\nmodel: default\ncan_message: []\n---\nYou are a.\n",
    );
    copyFileSync(
      join(DEFINITIONS, "evals", "rubrics", "overall.md"),
      join(root, "evals", "rubrics", "overall.md"),
    );
  });
  afterEach(() => rmSync(cliRoot, { recursive: true, force: true }));

  const dbFile = () => join(root, "data", "agents.db");

  async function cli(...args: string[]) {
    const out: string[] = [];
    const err: string[] = [];
    const code = await main(
      [...args, "--db", dbFile(), "--agents", join(root, "agents")],
      { out: (l) => out.push(l), err: (l) => err.push(l) },
    );
    return { code, out, err };
  }

  it("label writes a row by human and prints the split", async () => {
    const [id] = idsIn("dev", 1) as [string];
    const d = openDatabase(dbFile());
    seedTask(d, id);
    d.close();
    const { code, out } = await cli("evals", "label", id, "overall", "fail");
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(/dev/);
    const d2 = openDatabase(dbFile());
    const row = d2
      .prepare("SELECT task_id, rubric, verdict, by, split FROM eval_labels")
      .all();
    d2.close();
    expect(row).toEqual([
      {
        task_id: id,
        rubric: "overall",
        verdict: "fail",
        by: "human",
        split: "dev",
      },
    ]);
  });

  it("label refuses a bad verdict, an unknown task and an unknown rubric", async () => {
    const d = openDatabase(dbFile());
    seedTask(d, "t_a");
    d.close();
    expect((await cli("evals", "label", "t_a", "overall", "maybe")).code).toBe(
      2,
    );
    expect((await cli("evals", "label", "t_a")).code).toBe(2);
    const noTask = await cli("evals", "label", "t_none", "overall", "pass");
    expect(noTask.code).toBe(1);
    expect(noTask.err.join("\n")).toMatch(/task_id|t_none/);
    const noRubric = await cli("evals", "label", "t_a", "nope", "pass");
    expect(noRubric.code).toBe(1);
    expect(noRubric.err.join("\n")).toMatch(/rubric|nope/);
  });

  it("calibration prints a table with rubric, sha, model, n, TPR, TNR, kappa and the flag", async () => {
    const d = openDatabase(dbFile());
    const s = sqliteEvalsRepository(d, new SqliteDecisionReader(d));
    const dev = idsIn("dev", 20);
    for (const [i, id] of dev.entries()) {
      seedTask(d, id);
      const real = i < 10 ? "pass" : "fail";
      s.evalLabels.add({
        id: `l_${i}`,
        taskId: id,
        rubric: "overall",
        verdict: real,
        by: "human",
        split: "dev",
        at: "2026-12-19T10:00:00.000Z",
      });
      judge(s, id, real);
    }
    d.close();
    const { code, out } = await cli("evals", "calibration");
    expect(code).toBe(0);
    const text = out.join("\n");
    expect(text).toMatch(/rubric/);
    expect(
      out.some((l) =>
        /^overall\s+abcdef1\s+groq-oss\s+20\s+1\.00\s+1\.00\s+1\.00\s+calibrated/.test(
          l,
        ),
      ),
    ).toBe(true);
    expect(text).not.toMatch(/NaN|undefined/);
  });

  it("calibration --rubric narrows, and says so when there is nothing", async () => {
    const { code, out } = await cli(
      "evals",
      "calibration",
      "--rubric",
      "overall",
    );
    expect(code).toBe(0);
    expect(out).toEqual(["no judged items"]);
  });

  it("calibration --json prints the rows", async () => {
    const { out } = await cli("evals", "calibration", "--json");
    expect(JSON.parse(out.join("\n"))).toEqual([]);
  });
});
