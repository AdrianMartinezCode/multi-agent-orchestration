// Weekly judging (ADR 0227): the finished weeks and the judge tasks, in SQLite.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import type { DecisionReader } from "../../../src/core/gate/ports/out/decision.reader.ts";
import { sqliteEvalsRepository } from "../../../src/features/evals/adapters/out/sqlite/evals-repositories.ts";
import * as migrations from "../../../src/features/evals/adapters/out/sqlite/migration.ts";
import { SqliteJudgeTaskReader } from "../../../src/features/evals/adapters/out/sqlite/sqlite-judge-task.reader.ts";
import { SqliteJudgeWeekRepository } from "../../../src/features/evals/adapters/out/sqlite/sqlite-judge-week.repository.ts";
import { SqliteJudgedItemReader } from "../../../src/features/evals/adapters/out/sqlite/sqlite-judged-item.reader.ts";
import { JUDGE_BUDGET_USD } from "../../../src/features/evals/domain/model/judge.ts";

type Db = ReturnType<typeof openDatabase>;

const REQUESTER = "evals:judge-weekly";
const SINCE = "2026-12-28T00:00:00.000Z";
const AT = "2026-12-29T00:00:00.000Z";

const columns = (db: Db, table: string): string[] =>
  (db.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name);
const version = (db: Db) => db.pragma("user_version", { simple: true });
const WEEK_COLUMNS = ["week", "finished_at", "items", "done", "failed"];

let db: Db;
beforeEach(() => {
  db = openDatabase(":memory:");
});
afterEach(() => {
  db.close();
});

let taskSeq = 0;
const task = (
  over: {
    id?: string;
    agent?: string;
    requestedBy?: string;
    input?: string;
    state?: string;
    budgetUsd?: number | null;
    costUsd?: number;
    createdAt?: string;
  } = {},
): void => {
  const id = over.id ?? `t_${++taskSeq}`;
  const createdAt = over.createdAt ?? AT;
  db.prepare(
    `INSERT INTO tasks (id, agent, requested_by, thread, input, state, budget_usd, cost_usd, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    over.agent ?? "eval-judge",
    over.requestedBy ?? REQUESTER,
    id,
    over.input ?? "judge this",
    over.state ?? "completed",
    over.budgetUsd === undefined ? 1 : over.budgetUsd,
    over.costUsd ?? 0,
    createdAt,
    createdAt,
  );
};

describe("the judge weeks table", () => {
  it("is in a fresh store at the newest user_version", () => {
    expect(columns(db, "eval_judge_weeks")).toEqual(WEEK_COLUMNS);
    expect(version(db)).toBe(35);
  });

  it("has a migration that runs twice without error", () => {
    const m = migrations.EVALS_MIGRATION_V33;
    expect(m).toBeDefined();
    expect(m.version).toBe(33);
    expect(() => {
      m.up(db);
      m.up(db);
    }).not.toThrow();
  });

  it("is created when a store of version 32 is opened again", () => {
    const dir = mkdtempSync(join(tmpdir(), "judge-week-"));
    try {
      const path = join(dir, "store.db");
      const old = openDatabase(path);
      old.exec("DROP TABLE IF EXISTS eval_judge_weeks");
      old.pragma("user_version = 32");
      old.close();

      const again = openDatabase(path);
      expect(columns(again, "eval_judge_weeks")).toEqual(WEEK_COLUMNS);
      expect(version(again)).toBe(35);
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("SqliteJudgeWeekRepository", () => {
  const week = (monday: string, done = 2) => ({
    week: monday,
    finishedAt: AT,
    items: 4,
    done,
    failed: 1,
  });

  it("finds a week once it is added, and null before", () => {
    const repo = new SqliteJudgeWeekRepository(db);
    expect(repo.find("2026-12-21")).toBeNull();
    repo.add(week("2026-12-21"));
    expect(repo.find("2026-12-21")).toEqual(week("2026-12-21"));
  });

  it("leaves a week already written as it is", () => {
    const repo = new SqliteJudgeWeekRepository(db);
    repo.add(week("2026-12-21", 2));
    repo.add(week("2026-12-21", 3));
    expect(repo.find("2026-12-21")).toEqual(week("2026-12-21", 2));
  });

  it("gives the newest week as latest, and null when none", () => {
    const repo = new SqliteJudgeWeekRepository(db);
    expect(repo.latest()).toBeNull();
    repo.add(week("2026-12-21"));
    repo.add(week("2026-12-14"));
    expect(repo.latest()).toEqual(week("2026-12-21"));
  });
});

describe("SqliteJudgeTaskReader.spend", () => {
  const spend = () => new SqliteJudgeTaskReader(db).spend(REQUESTER, SINCE);

  it("is zero without tasks", () => {
    expect(spend()).toEqual({ spentUsd: 0, openUsd: 0 });
  });

  it("counts only the requester's tasks made at or after since", () => {
    task({ costUsd: 0.5, createdAt: SINCE });
    task({ costUsd: 0.25 });
    task({ costUsd: 7, createdAt: "2026-12-27T23:59:59.999Z" });
    task({ costUsd: 7, requestedBy: "evals:judge" });
    task({ state: "working", createdAt: "2026-12-27T23:59:59.999Z" });
    task({ state: "working", requestedBy: "evals:judge" });
    expect(spend()).toEqual({ spentUsd: 0.75, openUsd: 0 });
  });

  it("counts a completed task's cost, also when it is zero", () => {
    task({ costUsd: 0, budgetUsd: 1 });
    task({ costUsd: 0.2, budgetUsd: 1 });
    expect(spend().spentUsd).toBeCloseTo(0.2);
  });

  it("counts a failed or canceled task's budget, or its cost when higher", () => {
    task({ state: "failed", costUsd: 0.1, budgetUsd: 1 });
    task({ state: "canceled", costUsd: 3, budgetUsd: 2 });
    task({ state: "failed", costUsd: 0, budgetUsd: null });
    expect(spend().spentUsd).toBeCloseTo(1 + 3 + JUDGE_BUDGET_USD);
    expect(spend().openUsd).toBe(0);
  });

  it("counts the budgets of tasks not ended as open, not as spent", () => {
    task({ state: "submitted", budgetUsd: 1, costUsd: 0.4 });
    task({ state: "working", budgetUsd: 2 });
    task({ state: "input-required", budgetUsd: null });
    expect(spend().spentUsd).toBe(0);
    expect(spend().openUsd).toBeCloseTo(3 + JUDGE_BUDGET_USD);
  });
});

describe("SqliteJudgeTaskReader.openTask", () => {
  const open = () =>
    new SqliteJudgeTaskReader(db).openTask("eval-judge", "judge this");

  it("gives the newest task not ended with that agent and input", () => {
    task({ id: "t_new", state: "working", createdAt: AT });
    task({ id: "t_old", state: "submitted", createdAt: SINCE });
    task({ id: "t_done", createdAt: "2026-12-30T00:00:00.000Z" });
    expect(open()).toEqual({ id: "t_new", requestedBy: REQUESTER });
  });

  it("says who made the task, as only they may read it", () => {
    task({ id: "t_hand", state: "working", requestedBy: "evals:judge" });
    expect(open()).toEqual({ id: "t_hand", requestedBy: "evals:judge" });
  });

  it("finds a task in each state that has not ended", () => {
    for (const state of ["submitted", "working", "input-required"]) {
      db.exec("DELETE FROM tasks");
      task({ id: `t_${state}`, state });
      expect(open()).toEqual({ id: `t_${state}`, requestedBy: REQUESTER });
    }
  });

  it("is null for ended tasks, another agent and another input", () => {
    for (const state of ["completed", "failed", "canceled"]) {
      task({ state });
    }
    task({ state: "working", agent: "coder" });
    task({ state: "working", input: "judge this too" });
    expect(open()).toBeNull();
  });
});

describe("what the weekly judging reads", () => {
  it("gives the reason and time of each real judge row", () => {
    db.prepare(
      `INSERT INTO eval_results (id, case_id, trial, task_id, dimension, verdict, grader, reason, created_at)
       VALUES ('r1', 'c', 0, 't_1', 'success', 'unknown', 'judge:overall@abc', 'judge task: refused', ?)`,
    ).run(AT);
    expect(new SqliteJudgedItemReader(db).realRows()).toEqual([
      {
        taskId: "t_1",
        dimension: "success",
        grader: "judge:overall@abc",
        verdict: "unknown",
        reason: "judge task: refused",
        createdAt: AT,
      },
    ]);
  });

  it("is part of the evals repositories", () => {
    const decisions = { list: () => [] } as unknown as Pick<
      DecisionReader,
      "list"
    >;
    const repos = sqliteEvalsRepository(db, decisions) as unknown as Record<
      string,
      unknown
    >;
    expect(repos.judgeWeeks).toBeInstanceOf(SqliteJudgeWeekRepository);
    expect(repos.judgeTasks).toBeInstanceOf(SqliteJudgeTaskReader);
  });
});
