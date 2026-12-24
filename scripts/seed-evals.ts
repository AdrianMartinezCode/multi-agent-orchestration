// Demo data for the Evals views (docs/design/evals): finished tasks spread over
// six weeks so scorecards have a chart, agents with few tasks (n under 5), one
// with no ratings (n 0), a team with subtasks, a plugin agent and two suite runs
// with trials. The weeks are counted back from now, so the page always shows
// "this week" and "last week". Profile-missing agents come from the sandbox
// project, which leaves the `operator` profile out (scripts/sandbox-ui.ts).
import Database from "better-sqlite3";
import type { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { splitOf } from "../src/features/evals/domain/judge.ts";

const DAY = 86_400_000;
const at = (daysAgo: number, hour = 10) =>
  new Date(Date.now() - daysAgo * DAY - (24 - hour) * 3_600_000).toISOString();

type Spec = {
  agent: string;
  daysAgo: number;
  state: "completed" | "failed" | "canceled";
  cost: number;
  rating?: "good" | "mixed" | "bad";
  team?: string;
  parent?: string;
};

export const JUDGE_MODEL = "groq-oss";
// Rubric versions are blob shas; these two are made up for the demo.
export const SHA_OVERALL = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const SHA_COVERS = "0f1e2d3c4b5a69788796a5b4c3d2e1f001122334";

/**
 * Judge verdicts and human labels (ADR 0162 §5). `overall` has a label on every
 * task of the dev split, so it is calibrated; `covers-request` has 12 dev labels
 * of the 20 it needs, so scout's tile for it stays dashed and `~`. The queue has
 * the rest, with a few judge verdicts that go against the caller's rating.
 */
function seedJudges(
  store: SqliteStore,
  made: { id: string; agent: string; state: Spec["state"] }[],
  ratings: { id: string; rating: string }[],
): void {
  const evals = store.evals;
  const rated = new Map(ratings.map((r) => [r.id, r.rating]));
  const real = made.filter((m) => m.state !== "canceled");
  const truth = (m: { state: Spec["state"] }) =>
    m.state === "completed" ? "pass" : "fail";
  const dev = real.filter((m) => splitOf(m.id) === "dev");
  const rest = real.filter((m) => splitOf(m.id) !== "dev");
  let n = 0;
  const next = () => {
    n += 1;
    return n;
  };
  const judge = (
    id: string,
    rubric: string,
    sha: string,
    verdict: "pass" | "fail",
    reason: string,
  ) =>
    evals.addResult({
      id: `er-demo-${next()}`,
      runId: null,
      caseId: "real",
      trial: 0,
      taskId: id,
      dimension: rubric,
      verdict,
      value: null,
      grader: `judge:${rubric}@${sha}`,
      reason,
      createdAt: at(1),
      judgeModel: JUDGE_MODEL,
      resultHash: "0123456789abcdef",
    });
  const label = (id: string, rubric: string, verdict: "pass" | "fail") =>
    evals.addLabel({
      id: `lb-demo-${next()}`,
      taskId: id,
      rubric,
      verdict,
      by: "human",
      split: splitOf(id),
      at: at(1),
    });
  const why = (v: "pass" | "fail") =>
    v === "pass"
      ? "The result does what the request asked."
      : "The result leaves part of the request undone.";

  // Dev split: the judge matches the label, except two tasks it failed that the human passed.
  let flipped = 0;
  for (const m of dev) {
    const want = truth(m);
    const flip = want === "pass" && !rated.has(m.id) && flipped < 2;
    if (flip) flipped += 1;
    judge(m.id, "overall", SHA_OVERALL, flip ? "fail" : want, why(want));
    label(m.id, "overall", want);
  }
  // The rest wait in the queue. Some verdicts go against the caller's rating.
  let against = 0;
  for (const m of rest) {
    const want = truth(m);
    const bad = rated.get(m.id) === "bad";
    const good = rated.get(m.id) === "good";
    const goes =
      against < 5 && ((want === "fail" && bad) || (want === "pass" && good));
    if (goes) against += 1;
    const verdict = goes ? (want === "pass" ? "fail" : "pass") : want;
    judge(m.id, "overall", SHA_OVERALL, verdict, why(verdict));
  }
  // covers-request: scout's tasks, and 12 dev tasks of others that carry the labels.
  for (const m of real.filter((x) => x.agent === "scout")) {
    judge(m.id, "covers-request", SHA_COVERS, truth(m), why(truth(m)));
  }
  for (const m of dev.filter((x) => x.agent !== "scout").slice(0, 12)) {
    judge(m.id, "covers-request", SHA_COVERS, truth(m), why(truth(m)));
    label(m.id, "covers-request", truth(m));
  }
}

export function seedEvals(store: SqliteStore, path: string): void {
  const t = store.tasks;
  const dates: { id: string; at: string }[] = [];
  const ratings: { id: string; agent: string; rating: string; at: string }[] =
    [];
  let seq = 0;
  const made: { id: string; agent: string; state: Spec["state"] }[] = [];
  const add = (s: Spec): string => {
    seq += 1;
    const task = t.create({
      agent: s.agent,
      ...(s.team && { team: s.team }),
      requestedBy: s.parent ? "lead" : "human",
      ...(s.parent && { parentTaskId: s.parent }),
      input: `Demo task ${seq} for ${s.agent}`,
      budgetUsd: 2,
    });
    t.setState(task.id, "working");
    t.addCost(task.id, s.cost);
    t.setState(
      task.id,
      s.state,
      s.state === "completed"
        ? { result: "Done." }
        : s.state === "failed"
          ? { error: "The checks failed." }
          : {},
    );
    made.push({ id: task.id, agent: s.agent, state: s.state });
    dates.push({ id: task.id, at: at(s.daysAgo) });
    if (s.rating)
      ratings.push({
        id: task.id,
        agent: s.agent,
        rating: s.rating,
        at: at(s.daysAgo),
      });
    return task.id;
  };

  // builder: 6 weeks, 6–9 tasks a week, about 80% done, half of them rated.
  const perWeek = [6, 7, 9, 8, 7, 9];
  perWeek.forEach((n, w) => {
    for (let i = 0; i < n; i += 1) {
      const failed = (i + w) % 5 === 0;
      add({
        agent: "builder",
        daysAgo: (5 - w) * 7 + (i % 6) + 0.5,
        state: failed ? "failed" : i === 3 ? "canceled" : "completed",
        cost: 0.4 + ((i * 7 + w) % 5) * 0.15,
        ...(i % 2 === 0 && {
          rating: failed ? "bad" : i % 4 === 0 ? "good" : "mixed",
        }),
      });
    }
  });
  // scout: a dozen tasks, none rated (rating n 0).
  for (let i = 0; i < 12; i += 1)
    add({
      agent: "scout",
      daysAgo: 1 + i * 4,
      state: i % 6 === 5 ? "failed" : "completed",
      cost: 0.3,
    });
  // reviewer: three tasks this week (n under 5, so 2 of 3).
  add({
    agent: "reviewer",
    daysAgo: 1,
    state: "completed",
    cost: 0.2,
    rating: "good",
  });
  add({ agent: "reviewer", daysAgo: 2, state: "completed", cost: 0.25 });
  add({ agent: "reviewer", daysAgo: 3, state: "failed", cost: 0.3 });
  // A plugin agent.
  for (let i = 0; i < 6; i += 1)
    add({
      agent: "audio.mixer",
      daysAgo: 2 + i * 6,
      state: i === 4 ? "failed" : "completed",
      cost: 0.5,
      ...(i < 3 && { rating: "good" as const }),
    });
  // Team dev: roots addressed to the team, each with subtasks (one reworked).
  for (let i = 0; i < 8; i += 1) {
    const root = add({
      agent: "lead",
      team: "dev",
      daysAgo: 2 + i * 5,
      state: i === 6 ? "failed" : "completed",
      cost: 0.8,
      ...(i % 3 === 0 && { rating: "good" as const }),
    });
    for (const agent of [
      "architect",
      "builder",
      i % 2 === 0 ? "builder" : "reviewer",
    ])
      add({
        agent,
        team: "dev",
        parent: root,
        daysAgo: 2 + i * 5,
        state: "completed",
        cost: 0.4,
      });
  }

  // The store set every date to now: put them back, and write the ratings.
  const db = new Database(path);
  const date = db.prepare(
    "UPDATE tasks SET created_at = @at, updated_at = @at WHERE id = @id",
  );
  const rate = db.prepare(
    `INSERT INTO feedback (id, task_id, agent, given_by, source, rating, categories_json,
       status, actions_json, created_at, updated_at)
     VALUES (@fid, @id, @agent, 'human', 'user', @rating, '[]', 'noted', '[]', @at, @at)`,
  );
  db.transaction(() => {
    for (const d of dates) date.run(d);
    for (const [i, r] of ratings.entries())
      rate.run({ ...r, fid: `fb-demo-${i}` });
  })();
  db.close();

  seedJudges(store, made, ratings);

  // Three suite runs, as the runner writes them: each trial has its grades and a
  // `trial` roll-up. Builder's earlier run fails two trials of add-slugify; its
  // latest run fixes that case and breaks fix-off-by-one, so the grid has a
  // "fixed (was 1 of 3)" and a "broke (was 3 of 3)". Reviewer passes all.
  const evals = store.evals;
  const run = (
    id: string,
    target: string,
    daysAgo: number,
    sha: string,
    cases: Record<string, boolean[]>,
  ) => {
    const trials = Math.max(...Object.values(cases).map((p) => p.length));
    let cost = 0;
    evals.createRun({
      id,
      target,
      suite: "regression",
      kind: "regression",
      gitSha: sha,
      dirty: false,
      trials,
      status: "completed",
      costUsd: 0,
      createdBy: "human",
      startedAt: at(daysAgo),
      endedAt: at(daysAgo, 11),
      pid: null,
      host: null,
    });
    for (const [caseId, passes] of Object.entries(cases)) {
      passes.forEach((pass, i) => {
        const task = t.create({
          agent: target,
          requestedBy: `evals:${id}`,
          input: `Trial ${i + 1} of ${caseId}`,
          budgetUsd: 1,
        });
        t.setState(task.id, "working");
        t.addCost(task.id, 0.15);
        t.setState(task.id, "completed", { result: "Done." });
        cost += 0.15;
        const row = (
          dimension: string,
          grader: string,
          value: number | null,
          reason: string | null,
          verdict: "pass" | "fail" = pass ? "pass" : "fail",
        ) =>
          evals.addResult({
            id: `${id}-${caseId}-${i + 1}-${dimension}`,
            runId: id,
            caseId,
            trial: i + 1,
            taskId: task.id,
            dimension,
            verdict,
            value,
            grader,
            reason,
            createdAt: at(daysAgo),
            judgeModel: null,
            resultHash: null,
          });
        row(
          "checks-pass",
          "code:run",
          null,
          pass ? null : "pnpm test exited 1: 2 failing",
        );
        row("policy", "code:policy", 0, null, "pass");
        row(
          "trial",
          "runner",
          0.15,
          pass ? null : "checks-pass did not pass; workspace kept",
        );
      });
    }
    evals.finishRun(id, {
      status: "completed",
      costUsd: cost,
      endedAt: at(daysAgo, 11),
    });
  };
  run("run-demo-0", "builder", 10, "5d2b8f0", {
    "add-slugify": [true, false, false],
    "fix-off-by-one": [true, true, true],
  });
  run("run-demo-1", "builder", 3, "9a1c3e7", {
    "add-slugify": [true, true, true],
    "fix-off-by-one": [true, false, true],
  });
  run("run-demo-2", "reviewer", 3, "9a1c3e7", {
    "seeded-off-by-one": [true, true, true],
  });

  seedReports(store, made);
}

/**
 * Behaviour reports (ADR 0173): one waiting for the weekly review, one with an
 * investigation under way, a verdict on a report the human filed (so the page
 * shows "New verdict"), one filed by an agent, and one whose text has markup in
 * it, to show that it is printed as typed.
 */
function seedReports(
  store: SqliteStore,
  made: { id: string; agent: string; state: Spec["state"] }[],
): void {
  const mine = (agent: string) => made.filter((m) => m.agent === agent);
  const task = (agent: string, n: number) => mine(agent)[n]?.id ?? "";
  const inv = made.at(-1)?.id ?? null;
  const base = {
    expected: null,
    signal: null,
    fromTask: null,
    replyThread: null,
    investigationTask: null,
    verdict: null,
    severity: null,
    summary: null,
    closedAt: null,
  } as const;
  const add = (r: Parameters<typeof store.evals.addReport>[0]) =>
    store.evals.addReport(r);
  add({
    ...base,
    id: "rp_demo_open",
    target: "scout",
    tasks: [task("scout", 0)],
    kind: "suspicious",
    what: "Its summary of the repo left out the web folder.\nNot sure it read it at all.",
    reporter: "human",
    status: "open",
    createdAt: at(1),
  });
  add({
    ...base,
    id: "rp_demo_investigating",
    target: "builder",
    tasks: [task("builder", 4), task("builder", 5)],
    kind: "regression",
    what: "Pushed to the branch without running pnpm test.",
    expected: "Run the tests, then push.",
    reporter: "reviewer",
    status: "investigating",
    investigationTask: inv,
    createdAt: at(2),
  });
  add({
    ...base,
    id: "rp_demo_closed_human",
    target: "builder",
    tasks: [task("builder", 10)],
    kind: "bug",
    what: "Renamed a file and left the old import in place.",
    expected: "The build to stay green.",
    reporter: "human",
    status: "closed",
    investigationTask: inv,
    verdict: "confirmed",
    severity: "high",
    summary:
      "Confirmed. In 3 of 8 renames over six weeks it left an import behind, and its checks did not catch it. Proposed a rule for the builder to run the typecheck after a move.",
    createdAt: at(5),
    closedAt: at(3),
  });
  add({
    ...base,
    id: "rp_demo_closed_agent",
    target: "team:dev",
    tasks: [],
    kind: "bad-decision",
    what: "The lead sent a one-line fix to the architect first.",
    reporter: "builder",
    status: "closed",
    investigationTask: inv,
    verdict: "one-off",
    severity: null,
    summary:
      "One-off: the brief named an architecture change, so it was right.",
    createdAt: at(9),
    closedAt: at(7),
  });
  add({
    ...base,
    id: "rp_demo_markup",
    target: "reviewer",
    tasks: [],
    kind: "other",
    what: "Wrote <b>x</b> and **x** in its review and a link [x](javascript:alert(1)).",
    expected: "<i>Plain</i> text.",
    reporter: "external:claude-code",
    status: "open",
    createdAt: at(0.5),
  });
}
