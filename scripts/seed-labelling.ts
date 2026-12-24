// Demo data for Evals > Labels (docs/design/evals-labelling): one item in every
// state of automatic labelling. It runs after seedEvals, over its judged tasks.
// The switch stays off, so the sandbox starts no labeller turn of its own.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { loadRubrics } from "../src/features/evals/adapters/rubrics.ts";
import { splitOf } from "../src/features/evals/domain/judge.ts";
import type { LabelJob } from "../src/features/evals/ports/store.ts";
import { JUDGE_MODEL, SHA_OVERALL } from "./seed-evals.ts";

const REPO = join(fileURLToPath(import.meta.url), "..", "..");
const LABELLER = "eval-labeller";
const MODEL = "claude-opus-5-5";

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

export function seedLabelling(store: SqliteStore): void {
  const evals = store.evals;
  const tasks = store.tasks;
  // The labeller's label counts only against the rubric as it is now.
  const sha = loadRubrics(REPO).rubrics.get("overall")?.sha;
  if (!sha) return;
  let n = 0;

  /** A newer judge answer, which also puts the item at the top of its section. */
  const judge = (taskId: string, verdict: "pass" | "fail", minutes: number) => {
    n += 1;
    evals.addResult({
      id: `er-demo-lb-${n}`,
      runId: null,
      caseId: "real",
      trial: 0,
      taskId,
      dimension: "overall",
      verdict,
      value: null,
      grader: `judge:overall@${SHA_OVERALL}`,
      reason:
        verdict === "pass"
          ? "The result does what the request asked."
          : "The result leaves part of the request undone.",
      createdAt: ago(minutes),
      judgeModel: JUDGE_MODEL,
      resultHash: "0123456789abcdef",
    });
  };
  const labellingTask = (taskId: string, cost: number, done: boolean) => {
    const task = tasks.create({
      agent: LABELLER,
      requestedBy: "evals:label",
      input: `Label overall of ${taskId}`,
      budgetUsd: 1,
    });
    tasks.setState(task.id, "working");
    tasks.addCost(task.id, cost);
    if (done) tasks.setState(task.id, "completed", { result: "Labelled." });
    return task.id;
  };
  const job = (
    taskId: string,
    state: LabelJob["state"],
    o: Partial<LabelJob> & { cost?: number } = {},
  ) => {
    const { cost = 0.07, ...rest } = o;
    n += 1;
    evals.insertLabelJob({
      id: `lj-demo-${n}`,
      taskId,
      rubric: "overall",
      rubricSha: sha,
      attempt: 1,
      labelTaskId: labellingTask(taskId, cost, state !== "working"),
      state,
      verdict: null,
      rationale: null,
      evidence: [],
      error: null,
      model: MODEL,
      createdAt: ago(4),
      endedAt: state === "working" ? null : ago(2),
      ...rest,
    });
  };
  const label = (
    taskId: string,
    verdict: "pass" | "fail",
    by: string,
    minutes: number,
  ) => {
    n += 1;
    evals.addLabel({
      id: `lb-demo-lb-${n}`,
      taskId,
      rubric: "overall",
      verdict,
      by,
      split: splitOf(taskId),
      at: ago(minutes),
      ...(by === LABELLER && { rubricSha: sha, model: MODEL }),
    });
  };
  const evidence = (taskId: string): LabelJob["evidence"] => [
    { kind: "step", taskId, step: 3, quote: "pnpm test exited 1: 2 failing" },
    {
      kind: "file",
      path: "src/format/slugify.ts",
      line: 12,
      quote: "export const slugify = (s: string) => s.toLowerCase();",
    },
    { kind: "result", quote: "Done. All checks pass." },
  ];

  // Judged tasks nobody has labelled yet; the rest of them stay queued.
  const taken = new Set(
    evals
      .labels("overall")
      .filter((l) => !l.by.startsWith("feedback:"))
      .map((l) => l.taskId),
  );
  const free = [
    ...new Set(evals.judgedItems({ rubric: "overall" }).map((j) => j.taskId)),
  ].filter((id) => !taken.has(id));
  const [unsure, broke, running, agreed, against, overruled] = free;

  if (unsure) {
    judge(unsure, "pass", 30);
    job(unsure, "unsure", {
      verdict: "unsure",
      rationale:
        "The result says the checks pass, but step 3 shows two failing tests and no later run.",
      evidence: evidence(unsure),
    });
  }
  if (broke) {
    judge(broke, "fail", 31);
    job(broke, "retried", { cost: 0.03 });
    job(broke, "failed", {
      attempt: 2,
      cost: 0.03,
      error: "The labelling task ended without submitting a label.",
    });
  }
  if (running) {
    judge(running, "pass", 32);
    job(running, "working", { cost: 0.01 });
  }
  if (agreed) {
    judge(agreed, "pass", 33);
    job(agreed, "labelled", {
      verdict: "pass",
      rationale: "The diff adds what was asked and its tests pass.",
      evidence: evidence(agreed),
    });
    label(agreed, "pass", LABELLER, 20);
  }
  if (against) {
    judge(against, "pass", 34);
    job(against, "labelled", {
      verdict: "fail",
      rationale: "One of the two requested changes is missing.",
      evidence: evidence(against),
    });
    label(against, "fail", LABELLER, 18);
  }
  if (overruled) {
    judge(overruled, "fail", 35);
    job(overruled, "labelled", {
      verdict: "fail",
      rationale: "The request asked for a test, and none was added.",
      evidence: evidence(overruled).slice(1),
    });
    label(overruled, "fail", LABELLER, 16);
    label(overruled, "pass", "human", 9);
  }

  // A task of a held-out run: the labeller is never given it.
  const run = "run-demo-holdout";
  evals.createRun({
    id: run,
    target: "architect",
    suite: "holdout",
    kind: "regression",
    gitSha: "5d2b8f0",
    dirty: false,
    trials: 1,
    status: "completed",
    costUsd: 0,
    createdBy: "human",
    // Older than the other runs, so the list still opens on them.
    startedAt: ago(60 * 24 * 40),
    endedAt: ago(60 * 24 * 40 - 30),
    pid: null,
    host: null,
  });
  const held = tasks.create({
    agent: "architect",
    requestedBy: `evals:${run}`,
    input: "Held-out trial",
    budgetUsd: 1,
  });
  tasks.setState(held.id, "working");
  tasks.setState(held.id, "completed", { result: "Done." });
  // Its trial row: a task of a run stays out of the scorecards.
  evals.addResult({
    id: `${run}-trial`,
    runId: run,
    caseId: "held-out",
    trial: 1,
    taskId: held.id,
    dimension: "trial",
    verdict: "pass",
    value: 0.2,
    grader: "runner",
    reason: null,
    createdAt: ago(60 * 24 * 40),
    judgeModel: null,
    resultHash: null,
  });
  judge(held.id, "pass", 36);
}
