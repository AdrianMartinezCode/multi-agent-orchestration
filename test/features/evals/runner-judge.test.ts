// The judge grader of the runner (ADR 0162 §5, E3 spec piece 4) over fakes: a
// fake task service whose `eval-judge` tasks answer scripted text, and an
// in-memory store with the verdict cache.
import { describe, expect, it } from "vitest";
import {
  JUDGE_BUDGET_USD,
  JUDGE_TARGET,
} from "../../../src/features/evals/app/judge.ts";
import {
  type RunnerDeps,
  startRun,
} from "../../../src/features/evals/app/runner.ts";
import type { EvalCase } from "../../../src/features/evals/domain/case.ts";
import { resultHash } from "../../../src/features/evals/domain/judge.ts";
import type { Rubric } from "../../../src/features/evals/domain/rubric.ts";
import type { ResultRecord } from "../../../src/features/evals/ports/store.ts";

const rubric = (name: string, sha: string): Rubric => ({
  name,
  description: `${name} rubric`,
  text: `# ${name}`,
  sha,
});

const makeCase = (o: Partial<EvalCase> = {}): EvalCase => ({
  target: "writer",
  id: "summary",
  file: "agents/writer/evals/regression/summary.md",
  suite: "regression",
  heldout: false,
  trials: 1,
  workspace: { kind: "fixture", name: "small-ts" },
  checks: [{ dim: "success", kind: "state", state: "completed" }],
  judge: ["covers-request"],
  input: "Summarise the plan.",
  ...o,
});

type Answer = { state?: string; result: string | null; costUsd?: number };

function setup(opts: {
  cases?: EvalCase[];
  /** The judge task's answer, per call (0-based). */
  answers?: (call: number) => Answer;
  /** The trial task's result, per trial (1-based). */
  trialResult?: (trial: number) => string;
  rubrics?: { current: Map<string, Rubric> };
  noJudge?: boolean;
}) {
  const results: ResultRecord[] = [];
  const created: Parameters<RunnerDeps["tasks"]["create"]>[0][] = [];
  const canceled: string[] = [];
  const snaps = new Map<string, Answer>();
  const rubrics = opts.rubrics ?? {
    current: new Map([["covers-request", rubric("covers-request", "sha1")]]),
  };
  let judgeCalls = 0;
  let trials = 0;
  let ids = 0;
  const deps: RunnerDeps = {
    store: {
      createRun: () => {},
      finishRun: () => {},
      addResult: (r) => void results.push(r),
      taskCounts: () => ({
        denials: 0,
        timeouts: 0,
        stalls: 0,
        retries: 0,
        turns: 1,
        questions: 0,
      }),
      cachedVerdict: (grader, taskId, judgeModel, hash) =>
        [...results]
          .reverse()
          .find(
            (r) =>
              r.grader === grader &&
              r.taskId === taskId &&
              r.judgeModel === judgeModel &&
              r.resultHash === hash &&
              r.verdict !== "unknown",
          ) ?? null,
    },
    clock: { now: () => Date.parse("2026-12-19T10:00:00.000Z") },
    ids: { shortId: () => `id${ids++}` },
    git: {
      version: () => ({ sha: "abc1234", dirty: false }),
      changedFiles: async () => [],
    },
    workspaces: {
      create: async (req) => ({
        path: `/ws/${req.runId}/${req.caseId}-${req.trial}`,
        baseSha: "base1",
      }),
      cleanup: async () => {},
    },
    tasks: {
      create: async (req) => {
        created.push(req);
        if (req.target === JUDGE_TARGET) {
          const id = `j_${judgeCalls}`;
          snaps.set(id, (opts.answers ?? (() => ({ result: "" })))(judgeCalls));
          judgeCalls++;
          return { id };
        }
        trials++;
        const id = `t_${trials}`;
        snaps.set(id, {
          result: opts.trialResult?.(trials) ?? "Done: summary.",
          costUsd: 0.2,
        });
        return { id };
      },
      waitFinal: async (id) => {
        const s = snaps.get(id) as Answer;
        return { state: "completed", costUsd: 0, ...s };
      },
      cancel: async (id) => void canceled.push(id),
      workdir: () => null,
    },
    commands: { run: async () => ({ allowed: true, exitCode: 0, output: "" }) },
    cases: () => opts.cases ?? [makeCase()],
    ...(!opts.noJudge && {
      judge: {
        rubric: (name: string) => rubrics.current.get(name) ?? null,
        model: () => "groq-oss",
        item: (taskId: string, name: string) => {
          const r = rubrics.current.get(name);
          if (!r) return { error: `no rubric ${name}` };
          const result = snaps.get(taskId)?.result ?? "";
          return {
            item: {
              taskId,
              agent: "writer",
              input: "Summarise the plan.",
              result,
              trajectory: [],
              rubric: { name: r.name, sha: r.sha, text: r.text },
            },
          };
        },
      },
    }),
  };
  const run = async (req: Partial<Parameters<typeof startRun>[1]> = {}) => {
    const s = startRun(deps, { target: "writer", createdBy: "human", ...req });
    if ("error" in s) throw new Error(s.error);
    return s.done;
  };
  return {
    deps,
    results,
    created,
    canceled,
    run,
    rubrics,
    judgeCalls: () => judgeCalls,
  };
}

const pass = (r = "covers it") => ({
  result: JSON.stringify({ reasoning: r, verdict: "pass" }),
  costUsd: 0.01,
});
const judgeRows = (r: ResultRecord[]) =>
  r.filter((x) => x.grader.startsWith("judge:"));

describe("the judge grader", () => {
  it("given a case with judge covers-request and a judge answering pass, then a judge row is written and the trial passes", async () => {
    const t = setup({ answers: () => pass() });
    await t.run();
    const rows = judgeRows(t.results);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      dimension: "covers-request",
      grader: "judge:covers-request@sha1",
      verdict: "pass",
      reason: "covers it",
      taskId: "t_1",
      judgeModel: "groq-oss",
      resultHash: resultHash("Done: summary."),
    });
    const trial = t.results.find((r) => r.dimension === "trial");
    expect(trial?.verdict).toBe("pass");
  });

  it("given a fail answer, then the dimension fails and so does the trial", async () => {
    const t = setup({
      answers: () => ({
        result: '{"reasoning":"misses the ask","verdict":"fail"}',
      }),
    });
    await t.run();
    expect(judgeRows(t.results)[0]?.verdict).toBe("fail");
    expect(t.results.find((r) => r.dimension === "trial")?.verdict).toBe(
      "fail",
    );
  });

  it("given a judge answer that is not JSON, then the verdict is unknown with the raw text as reason", async () => {
    const t = setup({ answers: () => ({ result: "I think it passes" }) });
    await t.run();
    const row = judgeRows(t.results)[0];
    expect(row?.verdict).toBe("unknown");
    expect(row?.reason).toBe("I think it passes");
    expect(t.results.find((r) => r.dimension === "trial")?.verdict).toBe(
      "unknown",
    );
  });

  it("given a judge task that failed, then the verdict is unknown naming the task and state", async () => {
    const t = setup({ answers: () => ({ state: "failed", result: null }) });
    await t.run();
    const row = judgeRows(t.results)[0];
    expect(row?.verdict).toBe("unknown");
    expect(row?.reason).toBe("judge task j_0 failed");
  });

  it("given a judge task still running at the timeout, then it is canceled and the verdict is unknown", async () => {
    const t = setup({ answers: () => ({ state: "working", result: null }) });
    await t.run();
    expect(t.canceled).toEqual(["j_0"]);
    expect(judgeRows(t.results)[0]?.verdict).toBe("unknown");
  });

  it("given a rubric no file has, then the verdict is unknown naming it and no judge task is made", async () => {
    const t = setup({ cases: [makeCase({ judge: ["nope"] })] });
    await t.run();
    const row = t.results.find((r) => r.dimension === "nope");
    expect(row).toMatchObject({
      verdict: "unknown",
      reason: "no rubric nope",
      grader: "judge:nope",
    });
    expect(t.judgeCalls()).toBe(0);
  });

  it("given no judge configured, then the dimension is unknown with that reason", async () => {
    const t = setup({ noJudge: true });
    await t.run();
    const row = t.results.find((r) => r.dimension === "covers-request");
    expect(row).toMatchObject({
      verdict: "unknown",
      reason: "no judge configured",
    });
    expect(t.created.some((c) => c.target === JUDGE_TARGET)).toBe(false);
  });

  it("given the judge task is created, then it is capped at 0.35 USD and requested by evals:<run>", async () => {
    const t = setup({ answers: () => pass() });
    const report = await t.run();
    const call = t.created.find((c) => c.target === JUDGE_TARGET);
    expect(call?.input.split("\n")[0]).toBe("Judge item t_1:covers-request.");
    expect(call).toMatchObject({
      target: "eval-judge",
      budgetUsd: JUDGE_BUDGET_USD,
      requestedBy: `evals:${report.runId}`,
    });
    expect(call?.workspace).toBeUndefined();
    expect(JUDGE_BUDGET_USD).toBe(0.35);
  });

  it("given the judge task is created, then its input holds the item as JSON, so the judge needs no tool", async () => {
    const t = setup({ answers: () => pass() });
    await t.run();
    const input = t.created.find((c) => c.target === JUDGE_TARGET)?.input ?? "";
    const item = JSON.parse(input.slice(input.indexOf("{")));
    expect(item).toMatchObject({
      taskId: "t_1",
      input: "Summarise the plan.",
      result: "Done: summary.",
      rubric: { name: "covers-request", sha: "sha1", text: "# covers-request" },
    });
  });

  it("given a huge result, then the item in the input is cut to the size cap", async () => {
    const t = setup({
      answers: () => pass(),
      trialResult: () => "x".repeat(100_000),
    });
    await t.run();
    const input = t.created.find((c) => c.target === JUDGE_TARGET)?.input ?? "";
    expect(input).toContain("chars cut");
    const item = JSON.parse(input.slice(input.indexOf("{")));
    expect(item.result.length).toBeLessThanOrEqual(40_000);
    expect(item.result.length).toBeGreaterThan(39_900);
    expect(input.length).toBeLessThan(41_000);
  });

  it("given a judge answering with prose around the JSON verdict, then the verdict is read from it", async () => {
    const t = setup({
      answers: () => ({
        result:
          'Here is my verdict.\n```json\n{"reasoning": "covers it", "verdict": "pass"}\n```\nThanks.',
      }),
    });
    await t.run();
    expect(judgeRows(t.results)[0]).toMatchObject({
      verdict: "pass",
      reason: "covers it",
    });
  });

  it("given an item that cannot be built, then the verdict is unknown and no judge task is made", async () => {
    const t = setup({ answers: () => pass() });
    t.deps.judge = {
      ...(t.deps.judge as NonNullable<RunnerDeps["judge"]>),
      item: () => ({ error: "no task t_1" }),
    };
    await t.run();
    expect(judgeRows(t.results)[0]).toMatchObject({
      verdict: "unknown",
      reason: "item: no task t_1",
    });
    expect(t.judgeCalls()).toBe(0);
  });

  it("given a judge call, then its cost is part of the run cost", async () => {
    const t = setup({ answers: () => pass() });
    const report = await t.run();
    expect(report.costUsd).toBeCloseTo(0.21);
  });

  it("given the run budget left is below the judge cap, then the judge task gets what is left", async () => {
    const t = setup({ answers: () => pass() });
    await t.run({ budgetUsd: 0.23 });
    const call = t.created.find((c) => c.target === JUDGE_TARGET);
    expect(call?.budgetUsd).toBeCloseTo(0.03);
  });

  it("given the run budget is spent by the trial, then no judge is called and the dimension is unknown", async () => {
    const t = setup({ answers: () => pass() });
    await t.run({ budgetUsd: 0.2 });
    expect(t.judgeCalls()).toBe(0);
    const row = t.results.find((r) => r.dimension === "covers-request");
    expect(row?.verdict).toBe("unknown");
    expect(row?.reason).toMatch(/budget/);
  });
});

describe("the verdict cache", () => {
  it("given a task already judged with this rubric version, model and result, then a run copies the row with cached: and spends nothing", async () => {
    const seed: ResultRecord = {
      id: "er_old",
      runId: "e_old",
      caseId: "summary",
      trial: 1,
      taskId: "t_1",
      dimension: "covers-request",
      verdict: "pass",
      value: null,
      grader: "judge:covers-request@sha1",
      reason: "covers it",
      createdAt: "2026-12-18T10:00:00.000Z",
      judgeModel: "groq-oss",
      resultHash: resultHash("Done: summary."),
    };
    const t = setup({ answers: () => pass("fresh") });
    t.results.push(seed);
    const report = await t.run();
    expect(t.judgeCalls()).toBe(0);
    const row = judgeRows(t.results).at(-1) as ResultRecord;
    expect(row).toMatchObject({
      verdict: "pass",
      reason: "cached: covers it",
      judgeModel: "groq-oss",
      resultHash: seed.resultHash,
    });
    expect(row.id).not.toBe("er_old");
    expect(report.costUsd).toBeCloseTo(0.2);
  });

  it("given a changed result text, then the judge is called again", async () => {
    const t = setup({ answers: () => pass("fresh") });
    t.results.push({
      id: "er_old",
      runId: "e_old",
      caseId: "summary",
      trial: 1,
      taskId: "t_1",
      dimension: "covers-request",
      verdict: "pass",
      value: null,
      grader: "judge:covers-request@sha1",
      reason: "old",
      createdAt: "2026-12-18T10:00:00.000Z",
      judgeModel: "groq-oss",
      resultHash: resultHash("another text"),
    });
    await t.run();
    expect(t.judgeCalls()).toBe(1);
    expect(judgeRows(t.results).at(-1)?.reason).toBe("fresh");
  });

  it("given a changed rubric file (a new sha), then the judge is called again", async () => {
    const t = setup({ answers: () => pass("fresh") });
    t.results.push({
      id: "er_old",
      runId: "e_old",
      caseId: "summary",
      trial: 1,
      taskId: "t_1",
      dimension: "covers-request",
      verdict: "pass",
      value: null,
      grader: "judge:covers-request@oldsha",
      reason: "old",
      createdAt: "2026-12-18T10:00:00.000Z",
      judgeModel: "groq-oss",
      resultHash: resultHash("Done: summary."),
    });
    await t.run();
    expect(t.judgeCalls()).toBe(1);
  });

  it("given an earlier unknown row for the same task, rubric version, model and result, then it is no hit and the judge is called", async () => {
    const t = setup({ answers: () => pass("fresh") });
    t.results.push({
      id: "er_old",
      runId: "e_old",
      caseId: "summary",
      trial: 1,
      taskId: "t_1",
      dimension: "covers-request",
      verdict: "unknown",
      value: null,
      grader: "judge:covers-request@sha1",
      reason: "no idea",
      createdAt: "2026-12-18T10:00:00.000Z",
      judgeModel: "groq-oss",
      resultHash: resultHash("Done: summary."),
    });
    await t.run();
    expect(t.judgeCalls()).toBe(1);
    expect(judgeRows(t.results).at(-1)?.verdict).toBe("pass");
  });

  it("given a row of another judge model, then it is a miss", async () => {
    const t = setup({ answers: () => pass() });
    t.results.push({
      id: "er_old",
      runId: "e_old",
      caseId: "summary",
      trial: 1,
      taskId: "t_1",
      dimension: "covers-request",
      verdict: "fail",
      value: null,
      grader: "judge:covers-request@sha1",
      reason: "old",
      createdAt: "2026-12-18T10:00:00.000Z",
      judgeModel: "other-model",
      resultHash: resultHash("Done: summary."),
    });
    await t.run();
    expect(t.judgeCalls()).toBe(1);
  });
});
