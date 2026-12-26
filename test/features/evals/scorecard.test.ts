// The scorecard read model (ADR 0162 §2): facts in, weeks and rates out.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import { SqliteStore } from "../../../src/adapters/sqlite/sqlite-store.ts";
import type { Team } from "../../../src/core/domain/team.ts";
import type { AgentSpec } from "../../../src/core/domain/types.ts";
import { scorecardLines } from "../../../src/features/evals/app/render.ts";
import {
  buildScorecard,
  scopeOf,
  scorecardFor,
} from "../../../src/features/evals/app/scorecard.ts";
import {
  type ScorecardsInput,
  scorecardsView,
} from "../../../src/features/evals/app/view.ts";
import type { Profile } from "../../../src/features/evals/domain/profile.ts";
import { wilson } from "../../../src/features/evals/domain/stats.ts";
import type {
  EvalsStore,
  ScorecardFact,
  ScorecardScope,
} from "../../../src/features/evals/ports/store.ts";
import { judge, rate, seedTask } from "./label-seed.ts";

const MON = "2026-12-07T10:00:00.000Z";
let n = 0;

function fact(o: Partial<ScorecardFact> = {}): ScorecardFact {
  const createdAt = o.createdAt ?? MON;
  return {
    id: `t${n++}`,
    agent: "builder",
    state: "completed",
    createdAt,
    updatedAt: new Date(Date.parse(createdAt) + 60_000).toISOString(),
    costUsd: 0,
    rating: null,
    autoRating: null,
    check: null,
    denials: 0,
    timeouts: 0,
    stalls: 0,
    retries: 0,
    turns: 0,
    toolCalls: 0,
    treeSize: 1,
    depthSum: 0,
    maxDepth: 0,
    rework: 0,
    questions: 0,
    approvals: 0,
    ...o,
  };
}

const ALL = [
  "success",
  "rating",
  "verified",
  "policy",
  "efficiency",
  "collaboration",
];
const profile = (name: string, scorecard: string[]): Profile => ({
  name,
  description: name,
  scorecard,
  dimensions: [],
  rubrics: [],
});
const DEFAULT = profile(
  "default",
  ALL.filter((d) => d !== "collaboration"),
);
const LEAD = profile("lead", ALL);

const card = (facts: ScorecardFact[], p = DEFAULT) =>
  buildScorecard("builder", p, facts);

describe("judge tiles", () => {
  it.each([
    ["rubric versions", { sha: "aaa" }, { sha: "bbb" }],
    ["judge models", { model: "model-a" }, { model: "model-b" }],
  ])(
    "count a task once at its newest verdict across %s",
    (_name, older, newer) => {
      const root = mkdtempSync(join(tmpdir(), "scorecard-test-"));
      const store = new SqliteStore(join(root, "agents.db"));
      const db = openDatabase(join(root, "agents.db"));
      try {
        seedTask(db, "t_a");
        judge(store.evals, "t_a", "fail", {
          ...older,
          at: "2026-12-19T10:00:00.000Z",
        });
        judge(store.evals, "t_a", "pass", {
          ...newer,
          at: "2026-12-19T11:00:00.000Z",
        });
        const c = scorecardFor(store.evals, "builder", {
          ...profile("default", ["success"]),
          dimensions: [
            {
              name: "overall",
              grader: "judge",
              rubric: "overall",
              value: "rate",
            },
          ],
        });
        expect(c.total.judged?.overall).toMatchObject({ n: 1, pass: 1 });
      } finally {
        db.close();
        store.close();
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
});

describe("success", () => {
  it("counts completed and failed, and shows canceled apart", () => {
    const c = card([
      ...[1, 2, 3].map(() => fact()),
      fact({ state: "failed" }),
      fact({ state: "canceled" }),
      fact({ state: "canceled" }),
      fact({ state: "working" }),
    ]);
    const s = c.total.success;
    expect(s).toMatchObject({ n: 4, pass: 3, rate: 0.75, failed: 1 });
    expect(s?.low).toBe(wilson(3, 4)?.low);
    expect(s?.high).toBe(wilson(3, 4)?.high);
    expect(c.total.canceled).toBe(2);
    expect(c.total.tasks).toBe(7);
  });

  it("has null rate and interval when nothing finished", () => {
    const c = card([fact({ state: "working" })]);
    expect(c.total.success).toEqual({
      n: 0,
      pass: 0,
      rate: null,
      low: null,
      high: null,
      failed: 0,
    });
  });
});

describe("rating", () => {
  it("counts good as a pass and shows the three apart", () => {
    const c = card([
      fact({ rating: "good" }),
      fact({ rating: "mixed" }),
      fact({ rating: "bad" }),
      fact(), // unrated: out of n
    ]);
    expect(c.total.rating).toMatchObject({
      n: 3,
      pass: 1,
      good: 1,
      mixed: 1,
      bad: 1,
    });
    expect(c.total.rating?.rate).toBeCloseTo(1 / 3);
  });

  it("counts automatic ratings apart and never in the rate (ADR 0172)", () => {
    const c = card([
      fact({ rating: "good" }),
      fact({ autoRating: "good" }),
      fact({ autoRating: "mixed" }),
    ]);
    expect(c.total.rating).toMatchObject({
      n: 1,
      pass: 1,
      good: 1,
      mixed: 0,
      bad: 0,
      auto: { good: 1, mixed: 1, bad: 0 },
    });
    expect(c.total.rating?.rate).toBe(1);
  });

  it("has an empty auto count when no task has an automatic rating", () => {
    const c = card([fact({ rating: "bad" })]);
    expect(c.total.rating?.auto).toEqual({ good: 0, mixed: 0, bad: 0 });
  });

  it("shows the automatic ratings next to the explicit rate in the text", () => {
    const facts = [
      fact({ rating: "good" }),
      fact({ autoRating: "good" }),
      fact({ autoRating: "good" }),
      fact({ autoRating: "mixed" }),
    ];
    const line = scorecardLines(card(facts)).find((l) => /rating/.test(l));
    expect(line).toContain("rating 1/1 100%");
    expect(line).toContain(", auto +3 (2 good, 1 mixed)");
  });

  it("leaves the auto part out of the text when there is none", () => {
    const line = scorecardLines(card([fact({ rating: "good" })])).find((l) =>
      /rating/.test(l),
    );
    expect(line).not.toContain("auto");
  });
});

describe("verified", () => {
  const verdict = (result: string, state = "completed") => ({ state, result });

  it("passes on a first try the verifier passed, and fails on one it failed", () => {
    const c = card([
      fact({ check: verdict("Verdict: pass") }),
      fact({ check: verdict("Verdict: fail\n- [blocking] x") }),
      fact({ check: null }), // a rework or no verifier: out of n
    ]);
    expect(c.total.verified).toMatchObject({ n: 2, pass: 1 });
  });

  it("leaves out an unknown verdict", () => {
    const c = card([
      fact({ check: verdict("Verdict: unknown") }),
      fact({ check: verdict("looks fine to me") }),
      fact({ check: verdict("Verdict: pass", "failed") }),
      fact({ check: { state: "completed", result: null } }),
    ]);
    expect(c.total.verified).toMatchObject({ n: 0, pass: 0, rate: null });
  });

  it("reads the reviewer's findings count as a verdict", () => {
    const c = card([
      fact({ check: verdict("Verdict: no findings") }),
      fact({ check: verdict("Verdict: 2 findings\n- a\n- b") }),
    ]);
    expect(c.total.verified).toMatchObject({ n: 2, pass: 1 });
  });
});

describe("policy", () => {
  it("passes a task with no timeout, stall or retry, and counts each", () => {
    const c = card([
      fact(),
      fact({ timeouts: 1, stalls: 1 }),
      fact({ retries: 3 }),
      fact({ state: "working", timeouts: 9 }), // open: not judged yet
    ]);
    expect(c.total.policy).toMatchObject({
      n: 3,
      pass: 1,
      timeouts: 1,
      stalls: 1,
      retries: 3,
    });
  });

  it("does not fail a task for gate denials, and shows them per task", () => {
    const c = card([
      fact(),
      fact({ denials: 2 }),
      fact({ denials: 4, retries: 1 }),
      fact({ state: "working", denials: 9 }), // open: not judged yet
    ]);
    expect(c.total.policy).toMatchObject({
      n: 3,
      pass: 2,
      denials: 6,
      denialsPerTask: 2,
    });
  });

  it("has no denials per task when nothing finished", () => {
    const c = card([fact({ state: "working" })]);
    expect(c.total.policy?.denialsPerTask).toBeNull();
  });
});

describe("efficiency", () => {
  it("divides all cost by the completed tasks", () => {
    const c = card([
      fact({ costUsd: 1 }),
      fact({ costUsd: 3, state: "failed" }),
    ]);
    expect(c.total.efficiency?.costPerSuccessUsd).toBe(4);
  });

  it("has no cost per success without a completed task", () => {
    const c = card([fact({ costUsd: 3, state: "failed" })]);
    expect(c.total.efficiency?.costPerSuccessUsd).toBeNull();
  });

  it("averages turns and tool calls and takes the median wall time", () => {
    const at = (s: number) =>
      new Date(Date.parse(MON) + s * 1000).toISOString();
    const c = card([
      fact({ turns: 2, toolCalls: 4, updatedAt: at(60) }),
      fact({ turns: 4, toolCalls: 8, updatedAt: at(120) }),
      fact({ turns: 6, toolCalls: 0, updatedAt: at(3000) }),
      fact({ state: "working", turns: 100, updatedAt: at(9999) }),
    ]);
    expect(c.total.efficiency).toEqual({
      costPerSuccessUsd: 0,
      turnsPerTask: 4,
      toolCallsPerTask: 4,
      medianWallSeconds: 120,
    });
  });

  it("is all null for no finished task", () => {
    const c = card([]);
    expect(c.total.efficiency).toEqual({
      costPerSuccessUsd: null,
      turnsPerTask: null,
      toolCallsPerTask: null,
      medianWallSeconds: null,
    });
  });
});

describe("collaboration", () => {
  const tree = fact({
    treeSize: 3,
    depthSum: 3,
    maxDepth: 2,
    rework: 1,
    questions: 2,
    approvals: 1,
  });

  it("is absent from a profile that does not list it", () => {
    expect(card([tree]).total.collaboration).toBeUndefined();
    expect("collaboration" in card([tree]).total).toBe(false);
  });

  it("is on a profile that lists it, with the rework of one agent tasked twice", () => {
    const c = card([tree], LEAD);
    expect(c.total.collaboration).toEqual({
      subtasksPerTask: 2,
      meanDepth: 1,
      maxDepth: 2,
      reworkPerTask: 1,
      questionsPerTask: 2,
      approvalsPerTask: 1,
    });
  });

  it("averages over the trees", () => {
    const c = card([tree, fact()], LEAD);
    expect(c.total.collaboration).toMatchObject({
      subtasksPerTask: 1,
      meanDepth: 0.75,
      maxDepth: 2,
      reworkPerTask: 0.5,
    });
  });
});

describe("dimensions", () => {
  it("shows only what the profile lists, in its order", () => {
    const c = card([fact()], profile("min", ["rating", "success"]));
    expect(c.dimensions).toEqual(["rating", "success"]);
    expect(c.profile).toBe("min");
    expect(Object.keys(c.total).sort()).toEqual(
      ["canceled", "rating", "success", "tasks", "week"].sort(),
    );
  });
});

describe("weeks", () => {
  it("buckets by the UTC Monday of creation, oldest first, plus a total", () => {
    const c = card([
      fact({ createdAt: "2026-12-14T00:00:00.000Z" }), // Monday
      fact({ createdAt: "2026-12-13T23:59:59.000Z" }), // Sunday: the week before
      fact({ createdAt: "2026-12-08T12:00:00.000Z" }),
    ]);
    expect(c.weeks.map((w) => [w.week, w.tasks])).toEqual([
      ["2026-12-07", 2],
      ["2026-12-14", 1],
    ]);
    expect(c.total.week).toBe("all");
    expect(c.total.tasks).toBe(3);
    expect(c.total.success?.n).toBe(3);
  });

  it("has no weeks and an empty total for no facts", () => {
    const c = card([]);
    expect(c.weeks).toEqual([]);
    expect(c.total).toMatchObject({ week: "all", tasks: 0, canceled: 0 });
    expect(c.total.success?.rate).toBeNull();
    expect(c.total.success?.low).toBeNull();
    expect(c.total.success?.high).toBeNull();
  });

  it("keeps the versions it is given", () => {
    const v = { sha: "abc1234", date: "2026-12-08", subject: "Change it" };
    expect(buildScorecard("builder", DEFAULT, [], [v]).versions).toEqual([v]);
    expect(card([]).versions).toEqual([]);
  });
});

describe("scorecardFor", () => {
  it("reads the facts of an agent or a team, from since", () => {
    const seen: [ScorecardScope, string | undefined][] = [];
    const store: Pick<EvalsStore, "scorecardFacts"> = {
      scorecardFacts: (scope, since) => {
        seen.push([scope, since]);
        return [fact()];
      },
    };
    const a = scorecardFor(store, "builder", DEFAULT, { since: "2026-12-01" });
    const t = scorecardFor(store, "team:dev", DEFAULT);
    expect(seen).toEqual([
      [{ kind: "agent", id: "builder" }, "2026-12-01"],
      [{ kind: "team", id: "dev" }, undefined],
    ]);
    expect(a.target).toBe("builder");
    expect(t.target).toBe("team:dev");
    expect(t.total.tasks).toBe(1);
  });

  it("tells a team target from an agent id", () => {
    expect(scopeOf("team:dev")).toEqual({ kind: "team", id: "dev" });
    expect(scopeOf("plug.writer")).toEqual({
      kind: "agent",
      id: "plug.writer",
    });
  });
});

describe("scorecardsView over a real store", () => {
  const JUDGED: Profile = {
    name: "default",
    description: "default",
    scorecard: ["success", "rating"],
    dimensions: [
      { name: "overall", grader: "judge", rubric: "overall", value: "rate" },
    ],
    rubrics: ["overall"],
  };
  const TEAM_PROFILE: Profile = { ...JUDGED, name: "team" };
  const spec = (id: string) => ({ id, dir: `/defs/${id}` }) as AgentSpec;
  const team = (id: string) => ({ id, dir: `/defs/teams/${id}` }) as Team;

  let root: string;
  let store: SqliteStore;
  let db: ReturnType<typeof openDatabase>;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "evals-scorecards-view-"));
    store = new SqliteStore(join(root, "agents.db"));
    db = openDatabase(join(root, "agents.db"));
  });
  afterEach(() => {
    db.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  });

  const input = (): ScorecardsInput => ({
    // Out of order on purpose: the view sorts.
    specs: [spec("writer"), spec("builder")],
    teams: [team("ops"), team("dev")],
    profiles: [JUDGED, TEAM_PROFILE],
    profileLoadErrors: [],
    store: store.evals,
    versions: {
      commits: (dir, since) => [
        { sha: `${dir}@${since ?? "-"}`, date: "2026-12-01", subject: "v" },
      ],
    },
  });

  function seed() {
    seedTask(db, "t_1", { agent: "builder" });
    seedTask(db, "t_2", { agent: "builder", created: "2026-12-10T08:00:00Z" });
    seedTask(db, "t_3", { agent: "writer", created: "2026-12-11T08:00:00Z" });
    seedTask(db, "t_4", { agent: "builder", created: "2026-12-12T08:00:00Z" });
    db.prepare("UPDATE tasks SET team = 'dev' WHERE id = 't_4'").run();
    judge(store.evals, "t_1", "pass");
    judge(store.evals, "t_2", "fail");
    judge(store.evals, "t_3", "pass");
    judge(store.evals, "t_4", "pass");
    rate(db, "t_2", "human", "bad");
    for (const [i, id] of ["t_1", "t_2", "t_3"].entries()) {
      store.evals.addLabel({
        id: `l_${i}`,
        taskId: id,
        rubric: "overall",
        verdict: i === 1 ? "fail" : "pass",
        by: "human",
        split: "dev",
        at: "2026-12-19T10:00:00.000Z",
      });
    }
  }

  it("reads the labels and the judged items once, not once per target", () => {
    seed();
    const labels = vi.spyOn(store.evals, "labels");
    const judged = vi.spyOn(store.evals, "judgedItems");
    scorecardsView(input());
    expect(labels).toHaveBeenCalledTimes(1);
    expect(judged).toHaveBeenCalledTimes(1);
  });

  it("gives the scorecards scorecardFor gives a target on its own", () => {
    seed();
    const since = "2026-12-05T00:00:00.000Z";
    const inp = input();
    const targets = ["builder", "writer", "team:dev", "team:ops"];
    const profileOf = (t: string) =>
      t.startsWith("team:") ? TEAM_PROFILE : JUDGED;
    const dirOf = (t: string) =>
      t.startsWith("team:") ? `/defs/teams/${t.slice(5)}` : `/defs/${t}`;
    const expected = targets.map((t) =>
      scorecardFor(store.evals, t, profileOf(t), {
        since,
        versions: inp.versions.commits(dirOf(t), since),
      }),
    );
    const view = scorecardsView(inp, { since });
    expect(view.scorecards.map((c) => c.target)).toEqual(targets);
    expect(view.scorecards).toEqual(expected);
    // The data was there to be read: a judged tile and a task counted.
    expect(view.scorecards[0]?.total.judged?.overall?.n).toBeGreaterThan(0);
    expect(view.scorecards[0]?.total.tasks).toBeGreaterThan(0);
  });

  it("scorecardFor uses the calibration it is given and reads no labels", () => {
    seed();
    const labels = vi.spyOn(store.evals, "labels");
    const judged = vi.spyOn(store.evals, "judgedItems");
    const card = scorecardFor(store.evals, "builder", JUDGED, {
      calibrated: () => true,
    });
    expect(card.total.judged?.overall?.calibrated).toBe(true);
    expect(labels).not.toHaveBeenCalled();
    expect(judged).not.toHaveBeenCalled();
  });
});
