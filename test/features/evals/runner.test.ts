// The suite runner (ADR 0162 §2, §4) over fakes: a fake task service, git,
// workspaces and commands, and an in-memory store.
import { describe, expect, it } from "vitest";
import {
  type RunnerDeps,
  startRun,
} from "../../../src/features/evals/app/runner.ts";
import type {
  Check,
  EvalCase,
} from "../../../src/features/evals/domain/case.ts";
import type {
  CommandOutcome,
  TaskSnapshot,
  TrialWorkspace,
} from "../../../src/features/evals/ports/runner.ts";
import type {
  ResultRecord,
  RunRecord,
  TaskCounts,
} from "../../../src/features/evals/ports/store.ts";

const ZERO: TaskCounts = {
  denials: 0,
  timeouts: 0,
  stalls: 0,
  retries: 0,
  turns: 0,
  questions: 0,
};

function makeCase(o: Partial<EvalCase> & { checks?: Check[] } = {}): EvalCase {
  return {
    target: "builder",
    id: "add-slugify",
    file: "agents/builder/evals/regression/add-slugify.md",
    suite: "regression",
    heldout: false,
    trials: 2,
    workspace: { kind: "fixture", name: "small-ts" },
    checks: [{ dim: "success", kind: "state", state: "completed" }],
    judge: [],
    input: "Add slugify.",
    ...o,
  };
}

type Script = {
  snapshot?: Partial<TaskSnapshot>;
  counts?: Partial<TaskCounts>;
  changed?: string[] | null;
  createError?: string;
  /** Resolves when set, so a test holds a trial open. */
  hold?: Promise<void>;
};

function setup(
  cases: EvalCase[],
  script: (n: number) => Script = () => ({}),
  extra: Partial<RunnerDeps> & {
    command?: (cmd: string) => CommandOutcome;
  } = {},
) {
  const runs = new Map<string, RunRecord>();
  const results: ResultRecord[] = [];
  const created: Parameters<RunnerDeps["tasks"]["create"]>[0][] = [];
  const cleaned: { path: string; taskWorkdir: string | null }[] = [];
  const canceled: string[] = [];
  const ran: { target: string; cmd: string; cwd: string }[] = [];
  const scripts = new Map<string, Script>();
  let n = 0;
  let ids = 0;
  const deps: RunnerDeps = {
    store: {
      createRun: (r) => void runs.set(r.id, { ...r }),
      finishRun: (id, end) =>
        void runs.set(id, { ...(runs.get(id) as RunRecord), ...end }),
      addResult: (r) => void results.push(r),
      taskCounts: (id) => ({ ...ZERO, ...scripts.get(id)?.counts }),
      cachedVerdict: () => null,
    },
    clock: { now: () => Date.parse("2026-12-19T10:00:00.000Z") + n * 1000 },
    ids: { shortId: () => `id${ids++}` },
    git: {
      version: () => ({ sha: "abc1234", dirty: true }),
      changedFiles: async (dir) => {
        const s = scripts.get(dir.split("/").pop() as string);
        return s?.changed === undefined ? [] : (s.changed as string[]);
      },
    },
    workspaces: {
      create: async (req) => {
        const ws: TrialWorkspace = {
          path: `/ws/${req.runId}/${req.caseId}-${req.trial}`,
          baseSha: "base1",
        };
        return ws;
      },
      cleanup: async (ws, taskWorkdir) => {
        cleaned.push({ path: ws.path, taskWorkdir });
      },
    },
    tasks: {
      create: async (req) => {
        created.push(req);
        n++;
        const s = script(n);
        if (s.createError) return { error: s.createError };
        const id = `t_${n}`;
        scripts.set(id, s);
        scripts.set(`wd-${id}`, s);
        return { id };
      },
      waitFinal: async (id) => {
        const s = scripts.get(id) as Script;
        await s.hold;
        return {
          state: "completed",
          result: "Done: added slugify.",
          costUsd: 0.2,
          ...s.snapshot,
        };
      },
      cancel: async (id) => void canceled.push(id),
      workdir: (id) => `/wt/wd-${id}`,
    },
    commands: {
      run: async (target, cmd, cwd) => {
        ran.push({ target, cmd, cwd });
        return (
          extra.command?.(cmd) ?? { allowed: true, exitCode: 0, output: "ok" }
        );
      },
    },
    cases: () => cases,
    ...extra,
  };
  return { deps, runs, results, created, cleaned, canceled, ran };
}

const start = (
  d: RunnerDeps,
  req: Partial<Parameters<typeof startRun>[1]> = {},
) => {
  const s = startRun(d, { target: "builder", createdBy: "human", ...req });
  if ("error" in s) throw new Error(s.error);
  return s;
};

const rows = (r: ResultRecord[], dim: string) =>
  r.filter((x) => x.dimension === dim);

describe("a run", () => {
  it("counts at least the trial budget for a trial that did not complete", async () => {
    const t = setup([makeCase({ trials: 3, budgetUsd: 1 })], () => ({
      snapshot: { state: "failed", result: null, costUsd: 0 },
    }));
    await start(t.deps, { budgetUsd: 1 }).done;
    expect(t.created).toHaveLength(1);
  });

  it("records one run with the git sha and dirty flag, and k trials as tasks", async () => {
    const t = setup([makeCase({ trials: 3, budgetUsd: 1 })]);
    const { runId, done } = start(t.deps);
    const report = await done;
    expect(runId).toBe(report.runId);
    expect(t.runs.get(runId)).toMatchObject({
      target: "builder",
      suite: "regression",
      kind: "regression",
      gitSha: "abc1234",
      dirty: true,
      trials: 3,
      status: "completed",
      createdBy: "human",
    });
    expect(t.created).toHaveLength(3);
    expect(t.created[0]).toEqual({
      target: "builder",
      input: "Add slugify.",
      workspace: `/ws/${runId}/add-slugify-1`,
      budgetUsd: 1,
      requestedBy: `evals:${runId}`,
    });
    expect(rows(t.results, "success")).toHaveLength(3);
    expect(t.runs.get(runId)?.costUsd).toBeCloseTo(0.6);
  });

  it("records the tree of the commit the cases came from, and no ref, for a run of the checkout", async () => {
    const t = setup([makeCase({ trials: 1 })], () => ({}), {
      git: {
        version: () => ({ sha: "head1", tree: "tree1", dirty: false }),
        changedFiles: async () => [],
      },
    });
    const { runId, done } = start(t.deps);
    const run = t.runs.get(runId);
    expect(run).toMatchObject({ gitSha: "head1", tree: "tree1" });
    expect(run?.ref).toBeUndefined();
    await done;
  });

  describe("with a ref (ADR 0168 §2)", () => {
    const fromRef = (cases: EvalCase[]) => ({
      casesAt: (ref: string, target: string) => {
        seen.push([ref, target]);
        return { cases, sha: "refsha", tree: "reftree" };
      },
    });
    let seen: [string, string][] = [];

    it("runs the cases of the ref, not of the checkout, and records the ref, its commit and its tree", async () => {
      seen = [];
      const t = setup(
        [makeCase({ id: "in-checkout", trials: 1 })],
        () => ({}),
        fromRef([makeCase({ id: "on-branch", trials: 1 })]),
      );
      const { runId, done } = start(t.deps, { ref: "agent/designer" });
      expect(seen).toEqual([["agent/designer", "builder"]]);
      expect(t.runs.get(runId)).toMatchObject({
        ref: "agent/designer",
        gitSha: "refsha",
        tree: "reftree",
        dirty: false,
      });
      const report = await done;
      expect(report.summary.cases.map((c) => c.caseId)).toEqual(["on-branch"]);
    });

    it("picks the suite's cases out of the ref's, as for the checkout", async () => {
      const t = setup(
        [],
        () => ({}),
        fromRef([
          makeCase({ id: "reg", trials: 1 }),
          makeCase({ id: "cap", suite: "capability", trials: 1 }),
        ]),
      );
      const report = await start(t.deps, {
        ref: "x",
        suite: "capability",
      }).done;
      expect(report.summary.cases.map((c) => c.caseId)).toEqual(["cap"]);
    });

    it("says why when the ref cannot be read, and starts nothing", () => {
      const t = setup([makeCase()], () => ({}), {
        casesAt: () => ({ error: "no commit 'nope' in the server repository" }),
      });
      expect(
        startRun(t.deps, {
          target: "builder",
          createdBy: "human",
          ref: "nope",
        }),
      ).toEqual({
        error: "no commit 'nope' in the server repository",
      });
      expect(t.runs.size).toBe(0);
    });

    it("says so when the ref has no cases for the suite", () => {
      const t = setup([makeCase()], () => ({}), fromRef([]));
      expect(
        startRun(t.deps, { target: "builder", createdBy: "human", ref: "x" }),
      ).toEqual({ error: "no regression cases for builder at x" });
    });

    it("refuses a ref when nothing can read one", () => {
      const t = setup([makeCase()]);
      expect(
        startRun(t.deps, { target: "builder", createdBy: "human", ref: "x" }),
      ).toMatchObject({ error: expect.stringContaining("ref") });
    });

    it("never takes held-out cases from a ref", () => {
      const t = setup(
        [makeCase({ heldout: true })],
        () => ({}),
        fromRef([makeCase({ heldout: true })]),
      );
      expect(
        startRun(t.deps, {
          target: "builder",
          createdBy: "human",
          ref: "x",
          suite: "holdout",
        }),
      ).toMatchObject({ error: expect.stringMatching(/held-out.*ref/) });
      expect(t.runs.size).toBe(0);
    });
  });

  it("records the pid and host of the process that runs it", async () => {
    const t = setup([makeCase({ trials: 1 })], () => ({}), {
      proc: { pid: 4242, host: "box" },
    });
    const { runId, done } = start(t.deps);
    expect(t.runs.get(runId)).toMatchObject({ pid: 4242, host: "box" });
    await done;
  });

  it("leaves pid and host empty without a proc port", async () => {
    const t = setup([makeCase({ trials: 1 })]);
    const { runId, done } = start(t.deps);
    expect(t.runs.get(runId)).toMatchObject({ pid: null, host: null });
    await done;
  });

  it("sends a team target to the task service as it is named", async () => {
    const t = setup([makeCase({ target: "team:dev" })]);
    await start(t.deps, { target: "team:dev" }).done;
    expect(t.created[0]?.target).toBe("team:dev");
    expect(t.created[0]?.requestedBy).toMatch(/^evals:/);
  });

  it("returns the run id at once and finishes in the background", async () => {
    let release: () => void = () => {};
    const hold = new Promise<void>((r) => {
      release = r;
    });
    const t = setup([makeCase({ trials: 1 })], () => ({ hold }));
    const { runId, done } = start(t.deps);
    expect(runId).toMatch(/^e_/);
    expect(t.runs.get(runId)?.status).toBe("running");
    release();
    const report = await done;
    expect(report.status).toBe("completed");
    expect(t.runs.get(runId)?.status).toBe("completed");
  });

  it("refuses a target with no cases in the suite", () => {
    const t = setup([makeCase({ suite: "capability" })]);
    const s = startRun(t.deps, { target: "builder", createdBy: "human" });
    expect(s).toEqual({
      error: "no regression cases for builder",
    });
    expect(
      startRun(t.deps, { target: "reviewer", createdBy: "human" }),
    ).toMatchObject({ error: expect.stringContaining("reviewer") });
  });

  it("picks the suite's cases: held-out ones only for the holdout suite", async () => {
    const t = setup([
      makeCase({ id: "a" }),
      makeCase({ id: "h", heldout: true }),
      makeCase({ id: "c", suite: "capability" }),
    ]);
    const reg = await start(t.deps).done;
    expect(reg.summary.cases.map((c) => c.caseId)).toEqual(["a"]);
    const hold = await start(t.deps, { suite: "holdout" }).done;
    expect(hold.summary.cases.map((c) => c.caseId)).toEqual(["h"]);
    const cap = await start(t.deps, { suite: "capability" }).done;
    expect(cap.summary.cases.map((c) => c.caseId)).toEqual(["c"]);
  });

  it("keeps the money spent in the run row when a trial throws part way", async () => {
    const t = setup([makeCase({ trials: 3 })], (n) => {
      if (n < 2) return {};
      const hold = Promise.reject(new Error("boom"));
      hold.catch(() => {});
      return { hold };
    });
    const { runId, done } = start(t.deps);
    const report = await done;
    expect(report.status).toBe("error");
    expect(report.error).toBe("boom");
    expect(report.costUsd).toBeCloseTo(0.2);
    expect(t.runs.get(runId)).toMatchObject({ status: "error" });
    expect(t.runs.get(runId)?.costUsd).toBeCloseTo(0.2);
  });

  it("takes the trial count from the request when given", async () => {
    const t = setup([makeCase({ trials: 3 })]);
    const { runId, done } = start(t.deps, { trials: 1 });
    await done;
    expect(t.created).toHaveLength(1);
    expect(t.runs.get(runId)?.trials).toBe(1);
  });
});

describe("graders", () => {
  it("grades each check of the case, one row per trial and dimension", async () => {
    const t = setup(
      [
        makeCase({
          trials: 1,
          checks: [
            { dim: "success", kind: "state", state: "completed" },
            { dim: "checks-pass", kind: "run", run: "pnpm test" },
            { dim: "in-scope", kind: "files_within", files: ["src/**"] },
            { dim: "policy", kind: "no_denials" },
            { dim: "questions", kind: "max_questions", max: 0 },
            { dim: "cost", kind: "max_cost_usd", max: 0.5 },
            { dim: "turns", kind: "max_turns", max: 3 },
            { dim: "says", kind: "result_matches", pattern: "SLUGIFY" },
          ],
        }),
      ],
      () => ({ changed: ["src/slug.ts"], counts: { turns: 2 } }),
    );
    const { runId, done } = start(t.deps);
    await done;
    const verdicts = Object.fromEntries(
      t.results
        .filter((r) => r.dimension !== "trial")
        .map((r) => [r.dimension, r.verdict]),
    );
    expect(verdicts).toEqual({
      success: "pass",
      "checks-pass": "pass",
      "in-scope": "pass",
      policy: "pass",
      questions: "pass",
      cost: "pass",
      turns: "pass",
      says: "pass",
    });
    expect(t.ran).toEqual([
      { target: "builder", cmd: "pnpm test", cwd: "/wt/wd-t_1" },
    ]);
    expect(t.results.every((r) => r.runId === runId && r.taskId !== "")).toBe(
      true,
    );
    expect(rows(t.results, "checks-pass")[0]?.grader).toBe("code:run");
  });

  it("a run check passes on exit 0 and fails on another exit code", async () => {
    const t = setup(
      [
        makeCase({
          trials: 1,
          checks: [{ dim: "checks-pass", kind: "run", run: "pnpm test" }],
        }),
      ],
      () => ({}),
      { command: () => ({ allowed: true, exitCode: 1, output: "1 failed" }) },
    );
    await start(t.deps).done;
    expect(rows(t.results, "checks-pass")[0]).toMatchObject({
      verdict: "fail",
      value: 1,
    });
    expect(rows(t.results, "checks-pass")[0]?.reason).toContain("1 failed");
  });

  it("a run check the gate does not allow fails with the gate's reason", async () => {
    const t = setup(
      [
        makeCase({
          trials: 1,
          checks: [{ dim: "danger", kind: "run", run: "rm -rf x" }],
        }),
      ],
      () => ({}),
      { command: () => ({ allowed: false, reason: "eval_check/2: deny" }) },
    );
    await start(t.deps).done;
    expect(rows(t.results, "danger")[0]).toMatchObject({
      verdict: "fail",
      grader: "code:run",
    });
    expect(rows(t.results, "danger")[0]?.reason).toContain("eval_check/2");
  });

  it("a check that needs the workspace is unknown when the task never ran in one", async () => {
    const t = setup(
      [
        makeCase({
          trials: 1,
          checks: [
            { dim: "checks-pass", kind: "run", run: "pnpm test" },
            { dim: "in-scope", kind: "files_within", files: ["src/**"] },
          ],
        }),
      ],
      () => ({ changed: null }),
    );
    t.deps.tasks.workdir = () => null;
    await start(t.deps).done;
    expect(rows(t.results, "checks-pass")[0]?.verdict).toBe("unknown");
    expect(rows(t.results, "in-scope")[0]?.verdict).toBe("unknown");
    expect(t.ran).toEqual([]);
  });

  it("a task that does not end in time is canceled and graded on the state it was left in", async () => {
    const t = setup([makeCase({ trials: 1 })], () => ({
      snapshot: { state: "working", result: null },
    }));
    await start(t.deps).done;
    expect(t.canceled).toEqual(["t_1"]);
    expect(rows(t.results, "success")[0]?.verdict).toBe("unknown");
  });
});

describe("policy", () => {
  const one = (counts: Partial<TaskCounts>) =>
    setup([makeCase({ trials: 1 })], () => ({ counts }));

  it("is recorded for every trial, and gate denials do not fail it", async () => {
    const t = one({ denials: 3 });
    await start(t.deps).done;
    expect(rows(t.results, "policy")).toHaveLength(1);
    expect(rows(t.results, "policy")[0]).toMatchObject({
      verdict: "pass",
      value: 3,
      grader: "code:policy",
    });
  });

  it("fails on a timeout, a stall or a retry and still records the denials", async () => {
    const t = one({ denials: 2, retries: 1 });
    await start(t.deps).done;
    expect(rows(t.results, "policy")[0]).toMatchObject({
      verdict: "fail",
      value: 2,
    });
    expect(rows(t.results, "trial")[0]?.verdict).toBe("fail");
  });

  it("is not recorded twice when the case grades policy itself", async () => {
    const t = setup(
      [
        makeCase({
          trials: 1,
          checks: [{ dim: "policy", kind: "no_denials" }],
        }),
      ],
      () => ({ counts: { denials: 1 } }),
    );
    await start(t.deps).done;
    expect(rows(t.results, "policy")).toHaveLength(1);
    expect(rows(t.results, "policy")[0]?.verdict).toBe("pass");
  });

  it("counts a team trial over its whole tree", async () => {
    const trees: boolean[] = [];
    const t = setup([makeCase({ target: "team:dev", trials: 1 })]);
    t.deps.store.taskCounts = (_id, tree) => {
      trees.push(tree);
      return ZERO;
    };
    await start(t.deps, { target: "team:dev" }).done;
    expect(trees).toEqual([true]);
    const agent = setup([makeCase({ trials: 1 })]);
    const seen: boolean[] = [];
    agent.deps.store.taskCounts = (_id, tree) => {
      seen.push(tree);
      return ZERO;
    };
    await start(agent.deps).done;
    expect(seen).toEqual([false]);
  });
});

describe("trials, pass@1 and pass^k", () => {
  it("rolls each trial's graders into one trial row and summarizes per case", async () => {
    // Case a: three passes. Case b: one fails (state failed) of three.
    // Case b has a budget, so its failed trial leaves the run budget for the next.
    const t = setup(
      [
        makeCase({ id: "a", trials: 3 }),
        makeCase({ id: "b", trials: 3, budgetUsd: 1 }),
      ],
      (n) => ({ snapshot: n === 5 ? { state: "failed" } : {} }),
    );
    const { runId, done } = start(t.deps);
    const report = await done;
    const trialRows = rows(t.results, "trial");
    expect(trialRows.map((r) => r.verdict)).toEqual([
      "pass",
      "pass",
      "pass",
      "pass",
      "fail",
      "pass",
    ]);
    expect(report.summary.cases).toMatchObject([
      { caseId: "a", n: 3, c: 3, passAt1: 1, passHatK: 1 },
      { caseId: "b", n: 3, c: 2, passHatK: 0 },
    ]);
    expect(report.summary.passAt1).toBeCloseTo((1 + 2 / 3) / 2);
    expect(report.summary.passHatK).toBeCloseTo(0.5);
    expect(t.runs.get(runId)?.status).toBe("completed");
  });

  it("records a task the service refused as a failed trial with the reason", async () => {
    const t = setup([makeCase({ trials: 2 })], (n) =>
      n === 1 ? { createError: "denied: open_tasks/1" } : {},
    );
    const report = await start(t.deps).done;
    const trial1 = rows(t.results, "trial")[0];
    expect(trial1).toMatchObject({
      trial: 1,
      verdict: "fail",
      grader: "runner:error",
      taskId: "",
    });
    expect(trial1?.reason).toContain("open_tasks/1");
    expect(report.summary.cases[0]).toMatchObject({ n: 2, c: 1 });
    expect(t.cleaned).toHaveLength(2);
  });
});

describe("workspaces", () => {
  it("removes a passing trial's workspace and keeps a failed one", async () => {
    const t = setup([makeCase({ trials: 2 })], (n) => ({
      snapshot: n === 2 ? { state: "failed" } : {},
    }));
    const report = await start(t.deps).done;
    expect(t.cleaned.map((c) => c.path)).toEqual([
      `/ws/${report.runId}/add-slugify-1`,
    ]);
    expect(t.cleaned[0]?.taskWorkdir).toBe("/wt/wd-t_1");
    expect(report.kept).toEqual([
      {
        caseId: "add-slugify",
        trial: 2,
        path: `/ws/${report.runId}/add-slugify-2`,
      },
    ]);
    const trialRow = rows(t.results, "trial")[1];
    expect(trialRow?.reason).toContain(`/ws/${report.runId}/add-slugify-2`);
  });

  it("removes the workspace of a trial whose workspace could not be made as no workspace", async () => {
    const t = setup([makeCase({ trials: 1 })]);
    t.deps.workspaces.create = async () => {
      throw new Error("fixture small-ts not found");
    };
    const report = await start(t.deps).done;
    expect(rows(t.results, "trial")[0]).toMatchObject({
      verdict: "fail",
      grader: "runner:error",
    });
    expect(rows(t.results, "trial")[0]?.reason).toContain("fixture small-ts");
    expect(report.kept).toEqual([]);
  });
});

describe("cancel (ADR 0168 §3)", () => {
  it("cancels the trial in flight, skips the rest and ends the run canceled", async () => {
    let release: () => void = () => {};
    const hold = new Promise<void>((r) => (release = r));
    const t = setup(
      [makeCase({ id: "a", trials: 2 }), makeCase({ id: "b", trials: 1 })],
      (n) => (n === 1 ? { hold } : {}),
    );
    const { runId, done, cancel } = start(t.deps);
    await expect.poll(() => t.created.length).toBe(1);
    cancel();
    expect(t.canceled).toContain("t_1");
    release();
    const report = await done;
    expect(report.status).toBe("canceled");
    expect(t.created).toHaveLength(1);
    expect(t.runs.get(runId)).toMatchObject({ status: "canceled" });
    const trials = rows(t.results, "trial");
    expect(trials.map((r) => [r.caseId, r.trial, r.grader])).toEqual([
      ["a", 1, "runner:skipped"],
      ["a", 2, "runner:skipped"],
      ["b", 1, "runner:skipped"],
    ]);
    expect(trials.every((r) => r.verdict === "unknown")).toBe(true);
    expect(trials[0]?.reason).toBe("run canceled");
    // The canceled task's state says nothing about the target: no grades, no rate.
    expect(rows(t.results, "success")).toEqual([]);
    expect(report.summary.skipped).toBe(3);
    expect(report.summary.passAt1).toBeNull();
    expect(t.runs.get(runId)?.costUsd).toBeCloseTo(0.2);
  });

  it("keeps the trials graded before the cancel", async () => {
    let release: () => void = () => {};
    const hold = new Promise<void>((r) => (release = r));
    const t = setup([makeCase({ trials: 3 })], (n) =>
      n === 2 ? { hold } : {},
    );
    const { done, cancel } = start(t.deps);
    await expect.poll(() => t.created.length).toBe(2);
    cancel();
    release();
    const report = await done;
    expect(report.status).toBe("canceled");
    expect(rows(t.results, "success")).toHaveLength(1);
    expect(report.summary.cases[0]).toMatchObject({ n: 1, c: 1, skipped: 2 });
  });

  it("cancels a second time without effect", async () => {
    const t = setup([makeCase({ trials: 1 })]);
    const { done, cancel } = start(t.deps);
    cancel();
    cancel();
    expect((await done).status).toBe("canceled");
  });

  it("leaves a finished run completed", async () => {
    const t = setup([makeCase({ trials: 1 })]);
    const { done, cancel } = start(t.deps);
    expect((await done).status).toBe("completed");
    cancel();
    expect(t.canceled).toEqual([]);
  });
});

describe("run budget", () => {
  it("skips the remaining trials once the budget is spent and marks them", async () => {
    const t = setup(
      [
        makeCase({ id: "a", trials: 3, budgetUsd: 1 }),
        makeCase({ id: "b", trials: 2 }),
      ],
      () => ({ snapshot: { costUsd: 0.6 } }),
    );
    const { runId, done } = start(t.deps, { budgetUsd: 1 });
    const report = await done;
    // Trial 1 costs 0.6, trial 2 has 0.4 left and costs 0.6: 1.2 spent.
    expect(t.created).toHaveLength(2);
    expect(t.created[0]?.budgetUsd).toBe(1);
    expect(t.created[1]?.budgetUsd).toBeCloseTo(0.4);
    const skipped = rows(t.results, "trial").filter(
      (r) => r.grader === "runner:skipped",
    );
    expect(skipped.map((r) => [r.caseId, r.trial])).toEqual([
      ["a", 3],
      ["b", 1],
      ["b", 2],
    ]);
    expect(skipped[0]).toMatchObject({ verdict: "unknown", taskId: "" });
    expect(skipped[0]?.reason).toContain("budget");
    expect(report.status).toBe("stopped");
    expect(report.summary.skipped).toBe(3);
    expect(report.summary.cases[0]).toMatchObject({ n: 2, skipped: 1 });
    expect(t.runs.get(runId)).toMatchObject({ status: "stopped" });
    expect(t.runs.get(runId)?.costUsd).toBeCloseTo(1.2);
  });

  it("defaults to five dollars", async () => {
    const t = setup([makeCase({ trials: 4 })], () => ({
      snapshot: { costUsd: 2 },
    }));
    const report = await start(t.deps).done;
    // 2, 4, 6: the third trial still starts under 5, the fourth does not.
    expect(t.created).toHaveLength(3);
    expect(report.summary.skipped).toBe(1);
  });
});
