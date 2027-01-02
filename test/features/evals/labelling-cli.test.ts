// `pnpm cli evals labelling` (L2) through main() on a temp database: the view,
// the dispatcher's switch and one item labelled on request.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { lastFullWeek } from "../../../src/features/evals/domain/model/judge-week.ts";
import { main } from "../../../src/main/cli-main.ts";
import { AGENTS } from "../../definitions.ts";
import { seedTask } from "../../support/seed-task.ts";
import { judge } from "./label-seed.ts";

const agentsDir = AGENTS;

let root: string;
let dbFile: string;

/** Opens the database for one step; the command opens its own. */
function withStore<T>(work: (store: SqliteDatabase) => T): T {
  const store = new SqliteDatabase(dbFile);
  try {
    return work(store);
  } finally {
    store.close();
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "evals-labelling-cli-"));
  dbFile = join(root, "agents.db");
  withStore((store) => {
    for (const id of ["t_1", "t_2"]) {
      seedTask(store.tasks, {
        id,
        agent: "builder",
        requestedBy: "human",
        input: "Add slugify",
      });
      judge(store, id, "fail");
    }
    store.evalLabels.add({
      id: "l_1",
      taskId: "t_2",
      rubric: "overall",
      verdict: "pass",
      by: "human",
      split: "dev",
      at: "2026-12-19T11:00:00.000Z",
    });
  });
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main([...args, "--db", dbFile, "--agents", agentsDir], {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return { code, out, err };
}

const settings = () => withStore((s) => s.labelJobs.settings());
const jobs = () => withStore((s) => s.labelJobs.list());
const made = (requestedBy: "evals:label" | "evals:label-trial") =>
  withStore((s) => s.tasks.list({ requestedBy }));

describe("cli evals labelling", () => {
  it("--json prints the view, its items filtered by --state", async () => {
    const { code, out } = await cli(
      "evals",
      "labelling",
      "--state",
      "queued",
      "--json",
    );
    expect(code).toBe(0);
    expect(JSON.parse(out.join("\n"))).toMatchObject({
      settings: { enabled: false, maxRunning: 2, dailyUsd: 5, taskUsd: 1 },
      today: { spentUsd: 0, capUsd: 5 },
      counts: { queued: 1, labelled: 1 },
      items: [{ taskId: "t_1", rubric: "overall", state: "queued" }],
    });
  });

  it("prints a line for each item with its task, rubric and state", async () => {
    const { code, out } = await cli("evals", "labelling");
    expect(code).toBe(0);
    for (const [id, state] of [
      ["t_1", "queued"],
      ["t_2", "labelled"],
    ] as const) {
      const line = out.find((l) => l.includes(id));
      expect(line).toContain("overall");
      expect(line).toContain(state);
    }
  });

  it("says after the counts how the last week was judged, and that it stopped at the cap", async () => {
    const { week, nextAt } = lastFullWeek(Date.now());
    withStore((s) =>
      s.judgeWeeks.add({
        week,
        finishedAt: new Date().toISOString(),
        items: 150,
        done: 148,
        failed: 0,
      }),
    );
    const { out } = await cli("evals", "labelling");
    expect(out[2]).toBe(
      `judged week ${week}: 148 of 150 done, 0 failed, stopped at the $5 cap; next starts ${nextAt}`,
    );
    const json = await cli("evals", "labelling", "--json");
    expect(JSON.parse(json.out.join("\n")).judging).toEqual({
      week,
      items: 150,
      done: 148,
      failed: 0,
      finished: true,
      capped: true,
      nextAt,
    });
  });

  it("says that no week is judged yet", async () => {
    const { nextAt } = lastFullWeek(Date.now());
    const { out } = await cli("evals", "labelling");
    expect(out[2]).toBe(`no week judged yet; next starts ${nextAt}`);
  });

  it("says how a finished week was judged, with no cap text when it did not stop at it", async () => {
    const { week, nextAt } = lastFullWeek(Date.now());
    withStore((s) =>
      s.judgeWeeks.add({
        week,
        finishedAt: new Date().toISOString(),
        items: 150,
        done: 149,
        failed: 1,
      }),
    );
    const { out } = await cli("evals", "labelling");
    expect(out[2]).toBe(
      `judged week ${week}: 149 of 150 done, 1 failed; next starts ${nextAt}`,
    );
  });

  it("says that a week is being judged", async () => {
    const { week, nextAt } = lastFullWeek(Date.now());
    await cli("evals", "labelling", "on");
    const { out } = await cli("evals", "labelling");
    expect(out[2]).toBe(
      `judging week ${week}: 0 of 0 done, 0 failed; next starts ${nextAt}`,
    );
  });

  it("refuses a --state that is not one, as a usage error", async () => {
    expect((await cli("evals", "labelling", "--state", "queued")).code).toBe(0);
    const bad = await cli("evals", "labelling", "--state", "nope");
    expect(bad.code).toBe(2);
  });
});

describe("cli evals labelling on|off", () => {
  it("on enables and stores the flags", async () => {
    const { code } = await cli("evals", "labelling", "on", "--daily-usd", "3");
    expect(code).toBe(0);
    expect(settings()).toMatchObject({ enabled: true, dailyUsd: 3 });
  });

  it("off disables and stores the flags", async () => {
    withStore((s) => s.labelJobs.setSettings({ enabled: true }));
    const { code } = await cli(
      "evals",
      "labelling",
      "off",
      "--max-running",
      "4",
      "--task-usd",
      "0.5",
    );
    expect(code).toBe(0);
    expect(settings()).toMatchObject({
      enabled: false,
      maxRunning: 4,
      taskUsd: 0.5,
    });
  });

  it("stores nothing for a bad value", async () => {
    expect(
      (await cli("evals", "labelling", "on", "--max-running", "3")).code,
    ).toBe(0);
    const bad = await cli("evals", "labelling", "off", "--max-running", "0");
    expect(bad.code).not.toBe(0);
    expect(settings()).toMatchObject({ enabled: true, maxRunning: 3 });
  });
});

describe("cli evals labelling run", () => {
  it("makes a live job and task and prints the task id", async () => {
    const { code, out } = await cli("evals", "labelling", "run", "t_1:overall");
    expect(code).toBe(0);
    const [task] = made("evals:label");
    expect(out.join("\n")).toContain(task?.id);
    expect(jobs()).toMatchObject([{ taskId: "t_1", labelTaskId: task?.id }]);
  });

  it("--trial makes only a task and prints its id", async () => {
    const { code, out } = await cli(
      "evals",
      "labelling",
      "run",
      "t_1:overall",
      "--trial",
    );
    expect(code).toBe(0);
    const [task] = made("evals:label-trial");
    expect(out.join("\n")).toContain(task?.id);
    expect(jobs()).toEqual([]);
    expect(made("evals:label")).toEqual([]);
  });

  it("refuses an item of a held-out run and makes no task", async () => {
    withStore((store) => {
      store.evalRuns.create({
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
      seedTask(store.tasks, {
        id: "t_h",
        agent: "builder",
        requestedBy: "evals:e_h",
        input: "Add slugify",
      });
      judge(store, "t_h", "fail");
    });
    const { code, err } = await cli("evals", "labelling", "run", "t_h:overall");
    expect(code).not.toBe(0);
    expect(err.join("\n")).toMatch(/held-out/);
    expect(made("evals:label")).toEqual([]);
    expect(jobs()).toEqual([]);
  });
});
