// The weekly sampler (ADR 0162 §5, E3 spec piece 5): which real tasks are
// judged, and the judging itself over a fake task service.
import { describe, expect, it } from "vitest";
import {
  JUDGE_TARGET,
  judgeItem,
} from "../../../src/features/evals/app/judge.ts";
import {
  judgeSample,
  pickSample,
  SAMPLE_CAP_USD,
  SAMPLE_MAX_ITEMS,
  type SampleTask,
} from "../../../src/features/evals/app/sample.ts";
import { createEvalsService } from "../../../src/features/evals/app/service.ts";
import { resultHash } from "../../../src/features/evals/domain/judge.ts";
import type { Profile } from "../../../src/features/evals/domain/profile.ts";
import type { Rubric } from "../../../src/features/evals/domain/rubric.ts";
import type {
  ResultRecord,
  SampleCandidate,
} from "../../../src/features/evals/ports/store.ts";

const SINCE = "2026-12-14T00:00:00.000Z"; // a Monday

const task = (id: string, o: Partial<SampleTask> = {}): SampleTask => ({
  id,
  agent: "scout",
  createdAt: "2026-12-15T10:00:00.000Z",
  rated: false,
  profileRubrics: ["overall"],
  ...o,
});

const many = (n: number, o: Partial<SampleTask> = {}) =>
  Array.from({ length: n }, (_, i) => task(`t_${i}`, o));

describe("pickSample", () => {
  it("picks every rated task and 5 unrated ones of a target in a week", () => {
    const tasks = [
      ...many(12),
      task("r_1", { rated: true }),
      task("r_2", { rated: true }),
    ];
    const picked = pickSample(tasks, { since: SINCE });
    expect(picked).toHaveLength(7);
    expect(picked.map((p) => p.taskId)).toContain("r_1");
    expect(picked.map((p) => p.taskId)).toContain("r_2");
  });

  it("picks the same 5 on a second call, whatever the order of the input", () => {
    const tasks = many(12);
    const a = pickSample(tasks, { since: SINCE });
    const b = pickSample([...tasks].reverse(), { since: SINCE });
    expect(a.map((p) => p.taskId).sort()).toEqual(
      b.map((p) => p.taskId).sort(),
    );
    expect(a).toHaveLength(5);
  });

  it("takes up to 5 unrated tasks per week and per target", () => {
    const next = "2026-12-22T10:00:00.000Z";
    const tasks = [
      ...many(8),
      ...Array.from({ length: 8 }, (_, i) =>
        task(`n_${i}`, { createdAt: next }),
      ),
      ...Array.from({ length: 8 }, (_, i) =>
        task(`o_${i}`, { agent: "writer" }),
      ),
    ];
    const picked = pickSample(tasks, { since: SINCE });
    expect(picked).toHaveLength(15);
  });

  it("leaves out tasks requested by an eval run and tasks of the judge", () => {
    const tasks = [
      task("e_1", { requestedBy: "evals:e_x", rated: true }),
      task("j_1", { agent: JUDGE_TARGET, rated: true }),
      task("ok"),
    ];
    expect(pickSample(tasks, { since: SINCE }).map((p) => p.taskId)).toEqual([
      "ok",
    ]);
  });

  it("leaves out tasks of a labeller, rated ones too", () => {
    const tasks = [
      task("l_1", { rated: true, labeller: true } as Partial<SampleTask>),
      task("l_2", { labeller: true } as Partial<SampleTask>),
      task("ok"),
    ];
    expect(pickSample(tasks, { since: SINCE }).map((p) => p.taskId)).toEqual([
      "ok",
    ]);
  });

  it("leaves out tasks created before since", () => {
    const tasks = [task("old", { createdAt: "2026-12-01T00:00:00.000Z" })];
    expect(pickSample(tasks, { since: SINCE })).toEqual([]);
  });

  it("gives each picked task every rubric of its profile", () => {
    const tasks = [
      task("w", {
        agent: "writer",
        profileRubrics: ["covers-request", "sourced-claims", "overall"],
      }),
    ];
    expect(pickSample(tasks, { since: SINCE })).toEqual([
      { taskId: "w", rubric: "covers-request" },
      { taskId: "w", rubric: "sourced-claims" },
      { taskId: "w", rubric: "overall" },
    ]);
  });
});

// --- judgeSample over fakes ---

const rubric = (name: string): Rubric => ({
  name,
  description: name,
  text: `# ${name}`,
  sha: "sha1",
});

const profile = (o: Partial<Profile> = {}): Profile => ({
  name: "writer",
  description: "writer",
  scorecard: ["success"],
  dimensions: [
    {
      name: "covers",
      grader: "judge",
      rubric: "covers-request",
      value: "rate",
    },
  ],
  rubrics: ["covers-request", "overall"],
  ...o,
});

function setup(candidates: SampleCandidate[], costUsd = 0.01) {
  const results: ResultRecord[] = [];
  const created: Parameters<
    Parameters<typeof judgeSample>[0]["tasks"]["create"]
  >[0][] = [];
  let calls = 0;
  const deps: Parameters<typeof judgeSample>[0] = {
    store: {
      addResult: (r) => void results.push(r),
      cachedVerdict: (grader, taskId, model, hash) =>
        [...results]
          .reverse()
          .find(
            (r) =>
              r.grader === grader &&
              r.taskId === taskId &&
              r.judgeModel === model &&
              r.resultHash === hash &&
              r.verdict !== "unknown",
          ) ?? null,
      sampleTasks: (since, target) =>
        candidates.filter(
          (c) =>
            c.createdAt >= since &&
            (target === undefined || c.agent === target),
        ),
      realJudgeRows: () =>
        results
          .filter((r) => r.runId === null && r.grader.startsWith("judge:"))
          .map(({ taskId, dimension, grader, verdict }) => ({
            taskId,
            dimension,
            grader,
            verdict,
          })),
    },
    tasks: {
      create: async (req) => {
        created.push(req);
        return { id: `j_${calls++}` };
      },
      waitFinal: async () => ({
        state: "completed",
        costUsd,
        result: JSON.stringify({ reasoning: "ok", verdict: "pass" }),
      }),
      cancel: async () => {},
    },
    judge: {
      rubric: (name) => rubric(name),
      model: () => "groq-oss",
      item: (taskId, name) => ({
        item: {
          taskId,
          agent: "scout",
          input: "",
          result: "",
          trajectory: [],
          rubric: { name, sha: "sha1", text: "" },
        },
      }),
    },
    clock: { now: () => Date.parse("2026-12-19T10:00:00.000Z") },
    ids: {
      shortId: (() => {
        let n = 0;
        return () => `id${n++}`;
      })(),
    },
    profile: (agent) => (agent === "writer" ? profile() : null),
  };
  return { deps, results, created };
}

const cand = (
  id: string,
  o: Partial<SampleCandidate> = {},
): SampleCandidate => ({
  id,
  agent: "writer",
  team: null,
  createdAt: "2026-12-15T10:00:00.000Z",
  requestedBy: "human",
  result: `result of ${id}`,
  rated: false,
  ...o,
});

describe("judgeSample", () => {
  it("judges each picked task by each rubric and writes rows of no run", async () => {
    const { deps, results, created } = setup([cand("a")]);
    const out = await judgeSample(deps, { since: SINCE });
    expect(out).toMatchObject({ judged: 2, cached: 0, unknown: 0 });
    expect(
      results.map((r) => [r.runId, r.caseId, r.trial, r.dimension]),
    ).toEqual([
      [null, "real", 0, "covers"],
      [null, "real", 0, "overall"],
    ]);
    expect(results.every((r) => r.taskId === "a")).toBe(true);
    expect(results[0]?.grader).toBe("judge:covers-request@sha1");
    expect(results[0]?.judgeModel).toBe("groq-oss");
    expect(created.every((c) => c.requestedBy === "evals:judge")).toBe(true);
  });

  it("does not call the judge again for a result it judged before", async () => {
    const { deps, created } = setup([cand("a")]);
    await judgeSample(deps, { since: SINCE });
    const again = await judgeSample(deps, { since: SINCE });
    expect(again).toMatchObject({ judged: 2, cached: 2, costUsd: 0 });
    expect(created).toHaveLength(2);
  });

  it("limits itself to one target", async () => {
    const { deps } = setup([cand("a"), cand("b", { agent: "other" })]);
    const out = await judgeSample(deps, { target: "writer", since: SINCE });
    expect(out.judged).toBe(2);
  });

  it("never judges a task of eval-labeller, though it has a profile", async () => {
    const { deps, results } = setup([
      cand("l", { agent: "eval-labeller", rated: true }),
      cand("a"),
    ]);
    deps.profile = () => profile();
    await judgeSample(deps, { since: SINCE });
    expect([...new Set(results.map((r) => r.taskId))]).toEqual(["a"]);
  });

  it("never judges a task of an agent that `labeller` names", async () => {
    const { deps, results } = setup([
      cand("l", { agent: "other-labeller", rated: true }),
      cand("a"),
    ]);
    deps.profile = () => profile();
    const labeller = (agent: string) => agent === "other-labeller";
    await judgeSample({ ...deps, labeller } as typeof deps, { since: SINCE });
    expect([...new Set(results.map((r) => r.taskId))]).toEqual(["a"]);
  });

  // ADR 0168 §7: judge tasks run up to `parallel` at once.
  function gated() {
    let open = 0;
    let peak = 0;
    const release: (() => void)[] = [];
    const waitFinal = async () => {
      open++;
      peak = Math.max(peak, open);
      await new Promise<void>((resolve) => release.push(resolve));
      open--;
      return {
        state: "completed",
        costUsd: 0.01,
        result: JSON.stringify({ reasoning: "ok", verdict: "pass" }),
      };
    };
    /** Lets the waiting judge tasks finish, until none is left. */
    const drain = async () => {
      for (let guard = 0; guard < 200; guard++) {
        await new Promise((r) => setTimeout(r, 0));
        const next = release.splice(0);
        if (next.length === 0 && open === 0) return;
        for (const r of next) r();
      }
    };
    return { waitFinal, drain, peak: () => peak };
  }

  it("judges one item at a time when no parallel limit is given", async () => {
    const g = gated();
    const { deps } = setup(Array.from({ length: 4 }, (_, i) => cand(`t${i}`)));
    deps.tasks.waitFinal = g.waitFinal;
    const run = judgeSample(deps, { since: SINCE });
    await g.drain();
    expect((await run).judged).toBe(8);
    expect(g.peak()).toBe(1);
  });

  it("runs up to `parallel` judge tasks at once and grades every item", async () => {
    const g = gated();
    const { deps, results } = setup(
      Array.from({ length: 4 }, (_, i) => cand(`t${i}`)),
    );
    deps.tasks.waitFinal = g.waitFinal;
    const run = judgeSample({ ...deps, parallel: 3 }, { since: SINCE });
    await g.drain();
    const out = await run;
    expect(g.peak()).toBe(3);
    expect(out).toMatchObject({ judged: 8, unknown: 0, capped: false });
    expect(results).toHaveLength(8);
    expect(new Set(results.map((r) => `${r.taskId}:${r.grader}`)).size).toBe(8);
  });

  it("keeps the cap of five dollars when judges run in parallel", async () => {
    const { deps, created } = setup(
      Array.from({ length: 30 }, (_, i) => cand(`t${i}`, { rated: true })),
    );
    // Each judge spends the whole budget it was given, $0.35 at most.
    deps.tasks.waitFinal = async (id) => ({
      state: "completed",
      costUsd: created[Number(id.slice(2))]?.budgetUsd ?? 0,
      result: JSON.stringify({ reasoning: "ok", verdict: "pass" }),
    });
    const out = await judgeSample({ ...deps, parallel: 4 }, { since: SINCE });
    expect(out.capped).toBe(true);
    expect(out.costUsd).toBeGreaterThanOrEqual(5 - 1e-9);
    expect(out.costUsd).toBeLessThanOrEqual(SAMPLE_CAP_USD + 1e-9);
    // No more was granted to judge tasks than the cap can pay for. Their count
    // may pass 15, since one started near the cap gets less than $0.35.
    const granted = created.reduce((sum, c) => sum + (c.budgetUsd ?? 0), 0);
    expect(granted).toBeLessThanOrEqual(SAMPLE_CAP_USD + 1e-9);
    expect(out.judged).toBe(created.length);
  });

  it("the evals service hands its parallel limit to the sample", async () => {
    const g = gated();
    const { deps } = setup(Array.from({ length: 4 }, (_, i) => cand(`t${i}`)));
    deps.tasks.waitFinal = g.waitFinal;
    const service = createEvalsService({ ...deps, parallel: 2 } as never);
    const run = service.judgeSample({ since: SINCE });
    await g.drain();
    expect(await run).toMatchObject({ judged: 8 });
    expect(g.peak()).toBe(2);
  });

  it("a judge task that fails does not stop the others", async () => {
    const { deps } = setup(Array.from({ length: 3 }, (_, i) => cand(`t${i}`)));
    const waitFinal = deps.tasks.waitFinal;
    let n = 0;
    deps.tasks.waitFinal = async (id, ms) =>
      n++ === 1
        ? { state: "failed", costUsd: 0.01, result: null }
        : waitFinal(id, ms);
    const out = await judgeSample({ ...deps, parallel: 3 }, { since: SINCE });
    expect(out).toMatchObject({ judged: 6, unknown: 1 });
  });

  it("stops at the cap of five dollars and says so", async () => {
    const { deps } = setup(
      Array.from({ length: 5 }, (_, i) => cand(`t${i}`)),
      2,
    );
    const out = await judgeSample(deps, { since: SINCE });
    expect(SAMPLE_CAP_USD).toBe(5);
    expect(out.capped).toBe(true);
    expect(out.judged).toBeLessThan(10);
    expect(out.costUsd).toBeGreaterThanOrEqual(5);
  });

  describe("the item limit", () => {
    /** `n` rated tasks under a profile of one rubric, so picks are tasks. */
    function limitSetup(n: number, costUsd = 0.01) {
      const tasks = Array.from({ length: n }, (_, i) =>
        cand(`t${i}`, {
          rated: true,
          createdAt: `2026-12-15T10:${String(i).padStart(2, "0")}:00.000Z`,
        }),
      );
      const s = setup(tasks, costUsd);
      s.deps.profile = () => profile({ rubrics: ["overall"], dimensions: [] });
      return s;
    }

    /** An earlier pass of the same rubric version, model and result. */
    const cachedRow = (taskId: string): ResultRecord => ({
      id: `er_old_${taskId}`,
      runId: null,
      caseId: "real",
      trial: 0,
      taskId,
      dimension: "overall",
      verdict: "pass",
      value: null,
      grader: "judge:overall@sha1",
      reason: "",
      createdAt: "2026-12-16T10:00:00.000Z",
      judgeModel: "groq-oss",
      resultHash: resultHash(`result of ${taskId}`),
    });

    it("makes no more judge tasks than maxItems and says it was limited", async () => {
      const { deps, created } = limitSetup(5);
      const out = await judgeSample(deps, { since: SINCE, maxItems: 3 });
      expect(created).toHaveLength(3);
      expect(out).toMatchObject({
        judged: 3,
        created: 3,
        limited: true,
        capped: false,
      });
    });

    it("does not count cached items towards the limit", async () => {
      const { deps, results, created } = limitSetup(5);
      results.push(cachedRow("t0"), cachedRow("t1"));
      const out = await judgeSample(deps, { since: SINCE, maxItems: 3 });
      expect(created).toHaveLength(3);
      expect(out).toMatchObject({
        judged: 5,
        cached: 2,
        created: 3,
        limited: false,
      });
    });

    it("stops at the limit even when the later picks are cached", async () => {
      const { deps, results } = limitSetup(5);
      results.push(cachedRow("t3"), cachedRow("t4"));
      const out = await judgeSample(deps, { since: SINCE, maxItems: 3 });
      expect(out).toMatchObject({
        judged: 3,
        cached: 0,
        created: 3,
        limited: true,
      });
    });

    it("is not limited when the picks are exactly maxItems", async () => {
      const { deps } = limitSetup(3);
      const out = await judgeSample(deps, { since: SINCE, maxItems: 3 });
      expect(out).toMatchObject({ judged: 3, created: 3, limited: false });
    });

    it("keeps the limit when judges run in parallel", async () => {
      const { deps, created } = limitSetup(10, 0);
      const out = await judgeSample(
        { ...deps, parallel: 4 },
        { since: SINCE, maxItems: 3 },
      );
      expect(created).toHaveLength(3);
      expect(out).toMatchObject({ created: 3, limited: true, capped: false });
    });

    it("limits a call to 40 items when no maxItems is given", async () => {
      const { deps, created } = limitSetup(41, 0);
      const out = await judgeSample(deps, { since: SINCE });
      expect(SAMPLE_MAX_ITEMS).toBe(40);
      expect(created).toHaveLength(40);
      expect(out).toMatchObject({ created: 40, limited: true });
    });

    it("counts a judge task that failed as created", async () => {
      const { deps, created } = limitSetup(5);
      const waitFinal = deps.tasks.waitFinal;
      let n = 0;
      deps.tasks.waitFinal = async (id, ms) =>
        n++ === 0
          ? { state: "failed", costUsd: 0.01, result: null }
          : waitFinal(id, ms);
      const out = await judgeSample(deps, { since: SINCE, maxItems: 3 });
      expect(created).toHaveLength(3);
      expect(out).toMatchObject({ unknown: 1, created: 3, limited: true });
    });

    it("judges 40 items of $0.085 each in one call without being capped", async () => {
      const { deps, created } = limitSetup(40, 0.085);
      const out = await judgeSample(deps, { since: SINCE });
      expect(created).toHaveLength(40);
      expect(out).toMatchObject({
        judged: 40,
        created: 40,
        capped: false,
        limited: false,
      });
    });

    it("says capped, not limited, when the cap of five dollars is reached first", async () => {
      const { deps } = limitSetup(5, 2);
      const out = await judgeSample(deps, { since: SINCE, maxItems: 4 });
      expect(out).toMatchObject({
        judged: 3,
        created: 3,
        capped: true,
        limited: false,
      });
    });

    it("counts the budget of failed judge tasks that record no cost towards the cap", async () => {
      const { deps, created } = limitSetup(30);
      deps.tasks.waitFinal = async () => ({
        state: "failed",
        costUsd: 0,
        result: null,
      });
      const out = await judgeSample(deps, { since: SINCE });
      expect(out).toMatchObject({
        judged: 15,
        created: 15,
        unknown: 15,
        capped: true,
        limited: false,
      });
      expect(out.costUsd).toBeCloseTo(SAMPLE_CAP_USD);
      // The last one gets only what was left of the cap.
      expect(created.at(-1)?.budgetUsd).toBeCloseTo(0.1);
    });

    it("reports for a judge task that did not complete the larger of its cost and its budget", async () => {
      const { deps } = limitSetup(1);
      const failedAt = async (costUsd: number) => {
        const g = await judgeItem(
          {
            ...deps,
            tasks: {
              ...deps.tasks,
              waitFinal: async () => ({
                state: "failed",
                costUsd,
                result: null,
              }),
            },
          },
          {
            taskId: "t0",
            result: "result of t0",
            rubric: "overall",
            dim: "overall",
            requestedBy: "evals:judge",
          },
        );
        return g.costUsd;
      };
      expect([await failedAt(0), await failedAt(0.5)]).toEqual([0.35, 0.5]);
    });

    it("does not count a refused create", async () => {
      const { deps } = limitSetup(4);
      const create = deps.tasks.create;
      let n = 0;
      deps.tasks.create = async (req) =>
        n++ === 0 ? { error: "no" } : create(req);
      const out = await judgeSample(deps, { since: SINCE, maxItems: 3 });
      expect(out).toMatchObject({
        judged: 4,
        unknown: 1,
        created: 3,
        limited: false,
      });
    });

    it("does not count an item of a missing rubric", async () => {
      const { deps } = limitSetup(2);
      deps.profile = () =>
        profile({ rubrics: ["gone", "overall"], dimensions: [] });
      deps.judge.rubric = (name) => (name === "gone" ? null : rubric(name));
      const out = await judgeSample(deps, { since: SINCE, maxItems: 2 });
      expect(out).toMatchObject({
        judged: 4,
        unknown: 2,
        created: 2,
        limited: false,
      });
    });

    it("does not count an item that cannot be built", async () => {
      const { deps } = limitSetup(4);
      const item = deps.judge.item;
      deps.judge.item = (taskId, name) =>
        taskId === "t0" ? { error: "no task t0" } : item(taskId, name);
      const out = await judgeSample(deps, { since: SINCE, maxItems: 3 });
      expect(out).toMatchObject({
        judged: 4,
        unknown: 1,
        created: 3,
        limited: false,
      });
    });

    it("marks a grade as created only once its judge task was made", async () => {
      const { deps } = limitSetup(1);
      const req = {
        taskId: "t0",
        result: "result of t0",
        rubric: "overall",
        dim: "overall",
        requestedBy: "evals:judge",
      };
      const failed = await judgeItem(
        {
          ...deps,
          tasks: {
            ...deps.tasks,
            waitFinal: async () => ({
              state: "failed",
              costUsd: 0,
              result: null,
            }),
          },
        },
        req,
      );
      const refused = await judgeItem(
        {
          ...deps,
          tasks: { ...deps.tasks, create: async () => ({ error: "no" }) },
        },
        req,
      );
      expect([failed, refused]).toMatchObject([
        { created: true },
        { created: false, costUsd: 0 },
      ]);
    });
  });

  // Stale pairs: judged before, but not at the rubric's current version (sha1).
  describe("stale pairs", () => {
    /** A task from before the period, so only `stale` can pick it. */
    const old = (id: string, o: Partial<SampleCandidate> = {}) =>
      cand(id, { createdAt: "2026-11-02T10:00:00.000Z", ...o });

    /** A judge row of a real task, as an earlier sample wrote it. */
    const row = (
      taskId: string,
      rubricAt = "overall@sha0",
      o: Partial<ResultRecord> = {},
    ): ResultRecord => ({
      id: `er_old_${taskId}_${rubricAt}`,
      runId: null,
      caseId: "real",
      trial: 0,
      taskId,
      dimension: "overall",
      verdict: "pass",
      value: null,
      grader: `judge:${rubricAt}`,
      reason: "",
      createdAt: "2026-11-03T10:00:00.000Z",
      judgeModel: "groq-oss",
      resultHash: null,
      ...o,
    });

    /** `setup` with rows already there; `added` gives what the call wrote. */
    function seeded(
      candidates: SampleCandidate[],
      rows: ResultRecord[],
      costUsd?: number,
    ) {
      const s = setup(candidates, costUsd);
      s.results.push(...rows);
      const added = () =>
        s.results.slice(rows.length).map((r) => [r.taskId, r.grader]);
      return { ...s, added };
    }

    it("judges a pair whose rows are all of an older rubric version", async () => {
      const { deps, results, created } = seeded([old("a")], [row("a")]);
      const out = await judgeSample(deps, { stale: true });
      expect(out).toEqual({
        judged: 1,
        cached: 0,
        unknown: 0,
        costUsd: 0.01,
        capped: false,
        created: 1,
        limited: false,
      });
      expect(results).toHaveLength(2);
      expect(results[1]).toMatchObject({
        runId: null,
        caseId: "real",
        trial: 0,
        taskId: "a",
        dimension: "overall",
        grader: "judge:overall@sha1",
        verdict: "pass",
      });
      expect(created.map((c) => c.requestedBy)).toEqual(["evals:judge"]);
    });

    it("takes the rubric from the grader and keeps the newest row's dimension, without a profile", async () => {
      const { deps, results, added } = seeded(
        [old("a", { agent: "scout" })],
        [
          row("a", "sourced-claims@sha00", { dimension: "citations" }),
          row("a", "sourced-claims@sha0", { dimension: "sources" }),
        ],
      );
      const out = await judgeSample(deps, { stale: true });
      expect(out.judged).toBe(1);
      expect(added()).toEqual([["a", "judge:sourced-claims@sha1"]]);
      expect(results.at(-1)?.dimension).toBe("sources");
    });

    it("never adds a pair that was not judged before", async () => {
      const { deps, added } = seeded(
        [old("a"), old("never"), cand("fresh")],
        [row("a", "covers-request@sha0", { dimension: "covers" })],
      );
      await judgeSample(deps, { stale: true });
      expect(added()).toEqual([["a", "judge:covers-request@sha1"]]);
    });

    it("leaves a pair whose newest row at the current version is pass or fail", async () => {
      const { deps, added } = seeded(
        [old("passed"), old("failed"), old("retried"), old("a")],
        [
          row("passed"),
          row("passed", "overall@sha1"),
          row("failed"),
          row("failed", "overall@sha1", { verdict: "fail" }),
          row("retried", "overall@sha1", { verdict: "unknown" }),
          row("retried", "overall@sha1"),
          row("a"),
        ],
      );
      await judgeSample(deps, { stale: true });
      expect(added()).toEqual([["a", "judge:overall@sha1"]]);
    });

    it("picks again a pair whose newest row at the current version is unknown", async () => {
      const { deps, added } = seeded(
        [old("a"), old("b")],
        [
          row("a"),
          row("a", "overall@sha1", { verdict: "unknown" }),
          row("b", "overall@sha1"),
          row("b", "overall@sha1", { verdict: "unknown" }),
        ],
      );
      await judgeSample(deps, { stale: true });
      expect(added().sort()).toEqual([
        ["a", "judge:overall@sha1"],
        ["b", "judge:overall@sha1"],
      ]);
    });

    it("skips a rubric that has no file", async () => {
      const { deps, added } = seeded(
        [old("a")],
        [row("a", "removed@sha0", { dimension: "removed" }), row("a")],
      );
      deps.judge.rubric = (name) => (name === "removed" ? null : rubric(name));
      const out = await judgeSample(deps, { stale: true });
      expect(out).toMatchObject({ judged: 1, unknown: 0 });
      expect(added()).toEqual([["a", "judge:overall@sha1"]]);
    });

    it("skips a task that is gone", async () => {
      const { deps, added } = seeded([old("a")], [row("gone"), row("a")]);
      await judgeSample(deps, { stale: true });
      expect(added()).toEqual([["a", "judge:overall@sha1"]]);
    });

    it.each([
      ["a task of eval-judge", { agent: "eval-judge" }],
      ["a task of eval-labeller", { agent: "eval-labeller" }],
      ["a task of an agent that `labeller` names", { agent: "other-labeller" }],
      ["a task an eval run requested", { requestedBy: "evals:e_1" }],
    ])("skips %s", async (_, o) => {
      const { deps, added } = seeded(
        [old("x", o), old("a")],
        [row("x"), row("a")],
      );
      // As `isLabeller`, the dependency names eval-labeller too.
      deps.labeller = (agent) => agent.endsWith("-labeller");
      await judgeSample(deps, { stale: true });
      expect(added()).toEqual([["a", "judge:overall@sha1"]]);
    });

    it("limits the stale pairs to one target", async () => {
      const { deps, added } = seeded(
        [old("a"), old("b", { agent: "other" })],
        [row("a"), row("b")],
      );
      await judgeSample(deps, { stale: true, target: "writer" });
      expect(added()).toEqual([["a", "judge:overall@sha1"]]);
    });

    it("stops the stale pairs at the cap of five dollars and says so", async () => {
      const ids = Array.from({ length: 5 }, (_, i) => `t${i}`);
      const { deps } = seeded(
        ids.map((id) => old(id)),
        ids.map((id) => row(id)),
        2,
      );
      const out = await judgeSample(deps, { stale: true });
      expect(out).toMatchObject({ judged: 3, capped: true });
      expect(out.costUsd).toBeCloseTo(6);
    });

    it("judges stale pairs up to `parallel` at once", async () => {
      const g = gated();
      const ids = Array.from({ length: 4 }, (_, i) => `t${i}`);
      const { deps } = seeded(
        ids.map((id) => old(id)),
        ids.map((id) => row(id)),
      );
      deps.tasks.waitFinal = g.waitFinal;
      const run = judgeSample({ ...deps, parallel: 3 }, { stale: true });
      await g.drain();
      expect(await run).toMatchObject({ judged: 4 });
      expect(g.peak()).toBe(3);
    });

    it("makes no judge task and reports zeros when nothing is stale", async () => {
      const { deps, created } = seeded([cand("a")], [row("a", "overall@sha1")]);
      const out = await judgeSample(deps, { stale: true });
      expect(out).toEqual({
        judged: 0,
        cached: 0,
        unknown: 0,
        costUsd: 0,
        capped: false,
        created: 0,
        limited: false,
      });
      expect(created).toEqual([]);
    });

    it("a default call judges the period's picks first, then the stale pairs", async () => {
      const { deps, added } = seeded([old("a"), cand("new")], [row("a")]);
      const out = await judgeSample(deps);
      expect(out.judged).toBe(3);
      expect(added()).toEqual([
        ["new", "judge:covers-request@sha1"],
        ["new", "judge:overall@sha1"],
        ["a", "judge:overall@sha1"],
      ]);
    });

    it("a default call judges once a pair that is both picked and stale", async () => {
      const { deps, added } = seeded(
        [old("a"), cand("both")],
        [row("both"), row("a")],
      );
      const out = await judgeSample(deps);
      expect(out.judged).toBe(3);
      expect(added()).toEqual([
        ["both", "judge:covers-request@sha1"],
        ["both", "judge:overall@sha1"],
        ["a", "judge:overall@sha1"],
      ]);
    });

    it("a default call keeps one cap of five dollars over picks and stale pairs", async () => {
      const { deps, added } = seeded(
        [old("a"), old("b"), cand("new")],
        [row("a"), row("b")],
        2,
      );
      const out = await judgeSample(deps);
      expect(out).toMatchObject({ judged: 3, capped: true });
      expect(added().map(([taskId]) => taskId)).toEqual(["new", "new", "a"]);
    });

    it("judges stale pairs only in a call without since", async () => {
      const { deps, added } = seeded([old("a"), cand("new")], [row("a")]);
      await judgeSample(deps, { since: SINCE });
      expect(added().map(([taskId]) => taskId)).toEqual(["new", "new"]);
      await judgeSample(deps);
      expect(added().map(([taskId]) => taskId)).toContain("a");
    });
  });
});
