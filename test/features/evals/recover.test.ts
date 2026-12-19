// Interrupted runs (ADR 0162 §6, E3 piece 6): a run left `running` by a dead
// process on this host is marked `interrupted` when the server starts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";
import { markInterrupted } from "../../../src/features/evals/app/recover.ts";
import type { RunRecord } from "../../../src/features/evals/ports/store.ts";

type Db = ReturnType<typeof openDatabase>;

let db: Db;
let store: SqliteEvals;

beforeEach(() => {
  db = openDatabase(":memory:");
  store = new SqliteEvals(db);
});
afterEach(() => db.close());

const NOW = Date.parse("2026-12-19T11:00:00.000Z");
const DEAD = 111;
const LIVE = 222;

const run = (o: Partial<RunRecord>): RunRecord => ({
  id: "e_1",
  target: "builder",
  suite: "regression",
  kind: "regression",
  gitSha: "abc1234",
  dirty: false,
  trials: 1,
  status: "running",
  costUsd: 0,
  createdBy: "human",
  startedAt: "2026-12-19T10:00:00.000Z",
  endedAt: null,
  pid: null,
  host: null,
  ...o,
});

const proc = {
  pid: 999,
  host: "here",
  alive: (pid: number) => pid === LIVE,
};

const recover = () =>
  markInterrupted({ store, clock: { now: () => NOW }, proc });

describe("markInterrupted", () => {
  it("marks only a running run of this host whose pid is dead", () => {
    store.createRun(run({ id: "e_dead", pid: DEAD, host: "here" }));
    store.createRun(run({ id: "e_live", pid: LIVE, host: "here" }));
    store.createRun(run({ id: "e_other", pid: DEAD, host: "elsewhere" }));
    store.createRun(run({ id: "e_old" }));
    expect(recover()).toEqual(["e_dead"]);
    expect(store.getRun("e_dead")).toMatchObject({
      status: "interrupted",
      endedAt: new Date(NOW).toISOString(),
    });
    for (const id of ["e_live", "e_other", "e_old"]) {
      expect(store.getRun(id)).toMatchObject({
        status: "running",
        endedAt: null,
      });
    }
  });

  it("leaves a finished run alone, even with a dead pid", () => {
    store.createRun(
      run({
        id: "e_done",
        pid: DEAD,
        host: "here",
        status: "completed",
        endedAt: "2026-12-19T10:30:00.000Z",
      }),
    );
    expect(recover()).toEqual([]);
    expect(store.getRun("e_done")?.status).toBe("completed");
  });

  it("is a no-op the second time", () => {
    store.createRun(run({ id: "e_dead", pid: DEAD, host: "here" }));
    expect(recover()).toEqual(["e_dead"]);
    expect(recover()).toEqual([]);
  });
});
