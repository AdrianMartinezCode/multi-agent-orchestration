// The weekly sampler (ADR 0162 §5, E3 spec piece 5): which real tasks are
// judged, and the judging itself over a fake task service.
import { describe, expect, it } from "vitest";
import { JUDGE_TARGET } from "../../../src/features/evals/app/judge.ts";
import {
  judgeSample,
  pickSample,
  SAMPLE_CAP_USD,
  type SampleTask,
} from "../../../src/features/evals/app/sample.ts";
import { createEvalsService } from "../../../src/features/evals/app/service.ts";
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

  it("keeps the cap of one dollar when judges run in parallel", async () => {
    const { deps, created } = setup(
      Array.from({ length: 30 }, (_, i) => cand(`t${i}`, { rated: true })),
      0.05,
    );
    const out = await judgeSample({ ...deps, parallel: 4 }, { since: SINCE });
    expect(out.capped).toBe(true);
    expect(out.costUsd).toBeLessThanOrEqual(SAMPLE_CAP_USD + 1e-9);
    // No more judge tasks were started than the cap can pay for.
    expect(created.length).toBeLessThanOrEqual(20);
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

  it("stops at the cap of one dollar and says so", async () => {
    const { deps } = setup(
      Array.from({ length: 5 }, (_, i) => cand(`t${i}`)),
      0.4,
    );
    const out = await judgeSample(deps, { since: SINCE });
    expect(SAMPLE_CAP_USD).toBe(1);
    expect(out.capped).toBe(true);
    expect(out.judged).toBeLessThan(10);
    expect(out.costUsd).toBeGreaterThanOrEqual(1);
  });
});
