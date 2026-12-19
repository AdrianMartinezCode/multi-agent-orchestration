// A run's end reaches its starter (ADR 0168 §3): the message text, and the
// starter over a real store posting it in the starter's task thread.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { SqliteStore } from "../../../src/adapters/sqlite/sqlite-store.ts";
// First: the adapters import core modules that import the feature list.
import "../../../src/features/evals/index.ts";
import type { TaskServiceDeps } from "../../../src/core/app/task-service.ts";
import { applyTaskOps } from "../../../src/core/app/tasks.ts";
import {
  liveRuns,
  runStarterFor,
} from "../../../src/features/evals/adapters/run-tool.ts";
import { runEndMessage } from "../../../src/features/evals/app/run-end.ts";
import type { RunReport } from "../../../src/features/evals/app/runner.ts";
import type { EvalsService } from "../../../src/features/evals/app/service.ts";
import { summarizeRun } from "../../../src/features/evals/domain/summary.ts";

const report = (o: Partial<RunReport> = {}): RunReport => ({
  runId: "e_1",
  status: "completed",
  summary: summarizeRun(
    [
      { caseId: "a", trial: 1, verdict: "pass", skipped: false, costUsd: 0.5 },
      { caseId: "a", trial: 2, verdict: "fail", skipped: false, costUsd: 0.5 },
    ],
    { a: 2 },
  ),
  kept: [{ caseId: "secret-case", trial: 2, path: "/ws/secret-case-2" }],
  costUsd: 1.234,
  ...o,
});

describe("runEndMessage", () => {
  it("names the run, how it ended and its totals, and where to read more", () => {
    expect(
      runEndMessage(report(), { target: "builder", suite: "regression" }),
    ).toBe(
      "Eval run e_1 of builder (regression) completed. pass@1 50%, pass^k 0%, skipped 0, cost $1.23. Read it with get_eval_run e_1.",
    );
  });

  it("says canceled for a canceled run", () => {
    expect(
      runEndMessage(report({ status: "canceled" }), {
        target: "builder",
        suite: "capability",
      }),
    ).toContain("(capability) canceled.");
  });

  it("gives the error of a run that failed", () => {
    const text = runEndMessage(
      report({ status: "error", error: "disk full" }),
      {
        target: "builder",
        suite: "regression",
      },
    );
    expect(text).toContain("error.");
    expect(text).toContain("Error: disk full.");
  });

  it("holds totals only for a held-out run: no case, no path, no error text", () => {
    const text = runEndMessage(
      report({
        status: "error",
        error: "no cases in /data/evals-holdout/x/h.md",
      }),
      { target: "builder", suite: "holdout" },
    );
    expect(text).toContain("(holdout) error.");
    expect(text).not.toContain("holdout/x");
    expect(text).not.toContain("secret-case");
  });
});

describe("the run starter's end message", () => {
  const tmp = mkdtempSync(join(tmpdir(), "evals-run-end-"));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  const world = () => {
    const store = new SqliteStore(join(tmp, `${Math.random()}.db`));
    store.transaction(() =>
      applyTaskOps(store, [
        {
          op: "create",
          id: "t_lead",
          agent: "eval-lead",
          input: "review builder",
          requestedBy: "human",
        },
      ]),
    );
    const events: unknown[] = [];
    const deps = {
      store,
      events: { emit: (e: unknown) => void events.push(e) },
    } as unknown as TaskServiceDeps;
    const fake =
      (done: Promise<RunReport>): ((d: TaskServiceDeps) => EvalsService) =>
      () =>
        ({
          startRun: () => ({ runId: "e_1", done, cancel: () => {} }),
        }) as unknown as EvalsService;
    return { store, deps, events, fake };
  };
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const sent = (store: SqliteStore) =>
    store.threadMessages("task:t_lead").filter((m) => m.from === "evals:e_1");

  it("posts the run's end in the starter's task thread, to the starter", async () => {
    const w = world();
    const start = runStarterFor(w.deps, w.fake(Promise.resolve(report())));
    expect(
      start("builder", { createdBy: "eval-lead", replyThread: "task:t_lead" }),
    ).toEqual({ runId: "e_1" });
    await settle();
    const [message, ...more] = sent(w.store);
    expect(more).toEqual([]);
    expect(message).toMatchObject({
      to: "eval-lead",
      kind: "reply",
      thread: "task:t_lead",
    });
    expect(message?.body).toContain(
      "Eval run e_1 of builder (regression) completed",
    );
    expect(w.events).toHaveLength(1);
    expect(liveRuns.has("e_1")).toBe(false);
    w.store.close();
  });

  it("keeps the run live until it ends, so cancel_eval_run can stop it", async () => {
    const w = world();
    let finish: (r: RunReport) => void = () => {};
    const start = runStarterFor(
      w.deps,
      w.fake(new Promise<RunReport>((r) => (finish = r))),
    );
    start("builder", { createdBy: "eval-lead", replyThread: "task:t_lead" });
    expect(liveRuns.has("e_1")).toBe(true);
    expect(sent(w.store)).toEqual([]);
    finish(report({ status: "canceled" }));
    await settle();
    expect(liveRuns.has("e_1")).toBe(false);
    expect(sent(w.store)[0]?.body).toContain("canceled");
    w.store.close();
  });

  it("posts nothing when the starter has no thread, or its thread is not a task's", async () => {
    const w = world();
    runStarterFor(w.deps, w.fake(Promise.resolve(report())))("builder", {
      createdBy: "human",
    });
    runStarterFor(w.deps, w.fake(Promise.resolve(report())))("builder", {
      createdBy: "eval-lead",
      replyThread: "chat:x",
    });
    await settle();
    expect(w.events).toEqual([]);
    expect(w.store.threadMessages("chat:x")).toEqual([]);
    w.store.close();
  });

  it("posts nothing to a task that is already over", async () => {
    const w = world();
    w.store.transaction(() =>
      applyTaskOps(w.store, [{ op: "cancel", taskId: "t_lead", by: "human" }]),
    );
    runStarterFor(w.deps, w.fake(Promise.resolve(report())))("builder", {
      createdBy: "eval-lead",
      replyThread: "task:t_lead",
    });
    await settle();
    expect(sent(w.store)).toEqual([]);
    w.store.close();
  });

  it("does not throw when the run's end rejects", async () => {
    const w = world();
    runStarterFor(w.deps, w.fake(Promise.reject(new Error("boom"))))(
      "builder",
      {
        createdBy: "eval-lead",
        replyThread: "task:t_lead",
      },
    );
    await settle();
    expect(liveRuns.has("e_1")).toBe(false);
    w.store.close();
  });
});
