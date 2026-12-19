// Demo data for the Evals views (docs/design/evals): finished tasks spread over
// six weeks so scorecards have a chart, agents with few tasks (n under 5), one
// with no ratings (n 0), a team with subtasks, a plugin agent and two suite runs
// with trials. The weeks are counted back from now, so the page always shows
// "this week" and "last week". Profile-missing agents come from the sandbox
// project, which leaves the `operator` profile out (scripts/sandbox-ui.ts).
import Database from "better-sqlite3";
import type { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";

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

export function seedEvals(store: SqliteStore, path: string): void {
  const t = store.tasks;
  const dates: { id: string; at: string }[] = [];
  const ratings: { id: string; agent: string; rating: string; at: string }[] =
    [];
  let seq = 0;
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
}
