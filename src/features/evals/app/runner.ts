// The suite runner (ADR 0162 §2, §4): k trials of each case as real tasks to the
// target, graded by code, one `eval_results` row per trial and dimension plus one
// roll-up row per trial. It runs in the background: `startRun` returns the run id
// at once. Everything outside is a port (ports/runner.ts).
import type { Clock } from "../../../ports/clock.ts";
import type { Ids } from "../../../ports/ids.ts";
import type { EvalCase, Suite } from "../domain/case.ts";
import {
  type Grade,
  gradeCheck,
  gradePolicy,
  type TrialFacts,
  trialVerdict,
} from "../domain/grade.ts";
import {
  type RunSummary,
  summarizeRun,
  type TrialRow,
} from "../domain/summary.ts";
import type {
  CasesAt,
  EvalCommands,
  EvalGit,
  EvalJudge,
  EvalTasks,
  EvalWorkspaces,
  TrialWorkspace,
} from "../ports/runner.ts";
import type { EvalsStore } from "../ports/store.ts";
import {
  DEFAULT_JUDGE_TIMEOUT_MS,
  type JudgeGrade,
  judgeItem,
} from "./judge.ts";

/** `regression` and `capability` cases outside held-out folders, or the held-out ones. */
export type RunSuite = Suite | "holdout";

export const DEFAULT_RUN_BUDGET_USD = 5;
/** How long a trial's task may run before the runner cancels it. */
export const DEFAULT_TRIAL_TIMEOUT_MS = 30 * 60 * 1000;

export type RunnerDeps = {
  store: Pick<
    EvalsStore,
    "createRun" | "finishRun" | "addResult" | "taskCounts" | "cachedVerdict"
  >;
  clock: Pick<Clock, "now">;
  ids: Pick<Ids, "shortId">;
  git: EvalGit;
  workspaces: EvalWorkspaces;
  tasks: EvalTasks;
  commands: EvalCommands;
  /** Every valid case, read fresh on each run. */
  cases: () => EvalCase[];
  /** The cases of a target at a git ref (ADR 0168 §2); without it a run cannot take a `ref`. */
  casesAt?: CasesAt;
  trialTimeoutMs?: number;
  /** The process that runs the suite, recorded on the run so a restart can tell a dead run from a live one. */
  proc?: { pid: number; host: string };
  /** Grades a case's `judge:` rubrics; without it they grade `unknown`. */
  judge?: EvalJudge;
  /** How long one judge task may run; 5 minutes by default. */
  judgeTimeoutMs?: number;
};

export type RunRequest = {
  /** An agent id or `team:<id>`. */
  target: string;
  /** `regression` by default. */
  suite?: RunSuite;
  /** Trials per case, instead of each case's own. */
  trials?: number;
  /** The most the whole run may spend; 5 USD by default. */
  budgetUsd?: number;
  /** A git ref of the server repository to read the target's cases from, instead of the checkout (ADR 0168 §2). */
  ref?: string;
  /** Who started it: `human`, an agent or `external:<name>`. */
  createdBy: string;
};

export type RunReport = {
  runId: string;
  /** `completed`, `stopped` (the run budget was spent), `canceled` (its starter canceled it) or `error`. */
  status: "completed" | "stopped" | "canceled" | "error";
  summary: RunSummary;
  /** Workspaces kept because their trial did not pass. */
  kept: { caseId: string; trial: number; path: string }[];
  costUsd: number;
  /** Why the run ended with `error`. */
  error?: string;
};

const FINAL = ["completed", "failed", "canceled"];

/** What a cancel changes mid-run: the loop stops, and the trial in flight is dropped (ADR 0168 §3). */
type Control = { canceled: boolean; taskId: string | null };

const CANCELED_REASON = "run canceled";

/** The folder of the agent or team that owns a case file: `<owner>/<id>/evals/<suite>/<case>.md`. */
const ownerDir = (file: string) => file.split("/").slice(0, -3).join("/");

const selects = (c: EvalCase, suite: RunSuite) =>
  suite === "holdout" ? c.heldout : !c.heldout && c.suite === suite;

/**
 * Starts a run and returns its id at once; `done` settles when the last trial
 * is graded (it never rejects). An error is why nothing started.
 */
export function startRun(
  deps: RunnerDeps,
  req: RunRequest,
):
  | { runId: string; done: Promise<RunReport>; cancel: () => void }
  | { error: string } {
  const suite = req.suite ?? "regression";
  let all: EvalCase[];
  let at: { sha: string; tree: string } | null = null;
  if (req.ref === undefined) {
    all = deps.cases();
  } else {
    // Held-out cases live outside every checkout, so no ref holds them (ADR 0167).
    if (suite === "holdout") {
      return { error: "held-out cases are never read from a ref" };
    }
    if (!deps.casesAt) return { error: "a run cannot take a ref here" };
    const found = deps.casesAt(req.ref, req.target);
    if ("error" in found) return found;
    all = found.cases;
    at = found;
  }
  const cases = all
    .filter((c) => c.target === req.target && selects(c, suite))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (cases.length === 0) {
    return {
      error: `no ${suite} cases for ${req.target}${req.ref === undefined ? "" : ` at ${req.ref}`}`,
    };
  }
  const runId = `e_${deps.ids.shortId()}`;
  const planned = Object.fromEntries(
    cases.map((c) => [c.id, req.trials ?? c.trials]),
  );
  const run = {
    id: runId,
    target: req.target,
    suite,
    kind: (cases[0] as EvalCase).suite,
    trials: req.trials ?? Math.max(...cases.map((c) => c.trials)),
    createdBy: req.createdBy,
  };
  // A ref is a commit, so never dirty; the checkout is read at its HEAD.
  const version = at
    ? { sha: at.sha, tree: at.tree, dirty: false }
    : deps.git.version(ownerDir((cases[0] as EvalCase).file));
  // The row exists before the first await, so the id is real when it returns.
  deps.store.createRun({
    ...run,
    gitSha: version.sha,
    dirty: version.dirty,
    ...(req.ref !== undefined && { ref: req.ref }),
    ...(version.tree != null && { tree: version.tree }),
    status: "running",
    costUsd: 0,
    startedAt: new Date(deps.clock.now()).toISOString(),
    endedAt: null,
    pid: deps.proc?.pid ?? null,
    host: deps.proc?.host ?? null,
  });
  // What the trials spent so far, so an error part way keeps the run row true.
  const ledger = { spent: 0 };
  const control: Control = { canceled: false, taskId: null };
  const done = execute(deps, runId, req, cases, planned, ledger, control).catch(
    (err: unknown): RunReport => {
      const error = err instanceof Error ? err.message : String(err);
      deps.store.finishRun(runId, {
        status: "error",
        costUsd: ledger.spent,
        endedAt: new Date(deps.clock.now()).toISOString(),
      });
      return {
        runId,
        status: "error",
        summary: summarizeRun([], {}),
        kept: [],
        costUsd: ledger.spent,
        error,
      };
    },
  );
  /** Stops the run after the trial in flight is canceled; the rest are skipped. */
  const cancel = () => {
    if (control.canceled) return;
    control.canceled = true;
    if (control.taskId) {
      void deps.tasks.cancel(control.taskId).catch(() => {});
    }
  };
  return { runId, done, cancel };
}

async function execute(
  deps: RunnerDeps,
  runId: string,
  req: RunRequest,
  cases: EvalCase[],
  planned: Record<string, number>,
  ledger: { spent: number },
  control: Control,
): Promise<RunReport> {
  const budget = req.budgetUsd ?? DEFAULT_RUN_BUDGET_USD;
  const trials: TrialRow[] = [];
  const kept: RunReport["kept"] = [];
  const now = () => new Date(deps.clock.now()).toISOString();
  const record = (r: Record_Input) =>
    deps.store.addResult({
      judgeModel: null,
      resultHash: null,
      ...r,
      id: `er_${deps.ids.shortId()}`,
      runId,
      createdAt: now(),
    });

  for (const c of cases) {
    const k = planned[c.id] as number;
    for (let trial = 1; trial <= k; trial++) {
      if (control.canceled || ledger.spent >= budget) {
        record({
          caseId: c.id,
          trial,
          taskId: "",
          dimension: "trial",
          verdict: "unknown",
          value: 0,
          grader: "runner:skipped",
          reason: control.canceled
            ? CANCELED_REASON
            : `run budget of $${budget} spent`,
        });
        trials.push({
          caseId: c.id,
          trial,
          verdict: "unknown",
          skipped: true,
          costUsd: 0,
        });
        continue;
      }
      const left = budget - ledger.spent;
      const out = await runTrial(
        deps,
        runId,
        req.target,
        c,
        trial,
        left,
        record,
        control,
      );
      ledger.spent += out.costUsd;
      trials.push({
        caseId: c.id,
        trial,
        verdict: out.verdict,
        skipped: out.dropped === true,
        costUsd: out.costUsd,
      });
      if (out.kept) kept.push({ caseId: c.id, trial, path: out.kept });
    }
  }
  const summary = summarizeRun(trials, planned);
  const status = control.canceled
    ? "canceled"
    : summary.skipped > 0
      ? "stopped"
      : "completed";
  deps.store.finishRun(runId, {
    status,
    costUsd: ledger.spent,
    endedAt: now(),
  });
  return { runId, status, summary, kept, costUsd: ledger.spent };
}

/** A result row as a trial writes it; the judge keys are set only by judge grades. */
type Record_Input = Omit<
  Parameters<EvalsStore["addResult"]>[0],
  "id" | "runId" | "createdAt" | "judgeModel" | "resultHash"
> &
  Partial<
    Pick<Parameters<EvalsStore["addResult"]>[0], "judgeModel" | "resultHash">
  >;

type Record_ = (r: Record_Input) => void;

async function runTrial(
  deps: RunnerDeps,
  runId: string,
  target: string,
  c: EvalCase,
  trial: number,
  left: number,
  record: Record_,
  control: Control,
): Promise<{
  verdict: "pass" | "fail" | "unknown";
  costUsd: number;
  kept?: string;
  /** A trial the cancel cut short: it counts in no rate. */
  dropped?: boolean;
}> {
  const fail = (reason: string) => {
    record({
      caseId: c.id,
      trial,
      taskId: "",
      dimension: "trial",
      verdict: "fail",
      value: 0,
      grader: "runner:error",
      reason,
    });
    return { verdict: "fail" as const, costUsd: 0 };
  };

  let ws: TrialWorkspace;
  try {
    ws = await deps.workspaces.create({
      runId,
      caseId: c.id,
      trial,
      workspace: c.workspace,
    });
  } catch (err) {
    return fail(`workspace: ${(err as Error).message}`);
  }

  const asked = Math.min(c.budgetUsd ?? Number.POSITIVE_INFINITY, left);
  const made = await deps.tasks.create({
    target,
    input: c.input,
    workspace: ws.path,
    budgetUsd: asked,
    requestedBy: `evals:${runId}`,
  });
  if ("error" in made) {
    await deps.workspaces.cleanup(ws, null);
    return fail(`task: ${made.error}`);
  }

  // A cancel that came before the task existed took no task to stop.
  if (control.canceled) await deps.tasks.cancel(made.id);
  control.taskId = made.id;
  const snap = await deps.tasks.waitFinal(
    made.id,
    deps.trialTimeoutMs ?? DEFAULT_TRIAL_TIMEOUT_MS,
  );
  control.taskId = null;
  if (!FINAL.includes(snap.state)) await deps.tasks.cancel(made.id);
  const workdir = deps.tasks.workdir(made.id);
  if (control.canceled) {
    // The task was canceled with the run, so its state says nothing about the target.
    record({
      caseId: c.id,
      trial,
      taskId: made.id,
      dimension: "trial",
      verdict: "unknown",
      value: snap.costUsd,
      grader: "runner:skipped",
      reason: CANCELED_REASON,
    });
    await deps.workspaces.cleanup(ws, workdir);
    return {
      verdict: "unknown",
      costUsd: snap.costUsd,
      dropped: true,
    };
  }
  const counts = deps.store.taskCounts(made.id, target.startsWith("team:"));
  const changedFiles = workdir
    ? await deps.git.changedFiles(workdir, ws.baseSha).catch(() => null)
    : null;
  const facts: TrialFacts = {
    state: snap.state,
    result: snap.result,
    costUsd: snap.costUsd,
    turns: counts.turns,
    questions: counts.questions,
    denials: counts.denials,
    timeouts: counts.timeouts,
    stalls: counts.stalls,
    retries: counts.retries,
    changedFiles,
  };

  const grades: (Grade &
    Partial<Pick<JudgeGrade, "judgeModel" | "resultHash">>)[] = [];
  for (const check of c.checks) {
    grades.push(
      check.kind === "run"
        ? await gradeRun(deps, target, check.dim, check.run, workdir)
        : gradeCheck(check, facts),
    );
  }
  // Every trial has a policy grade, whether or not the case asks for one.
  if (!grades.some((g) => g.dim === "policy")) grades.push(gradePolicy(facts));

  // The judges' own spend counts against the run, so a judge task is capped at what is left.
  let judgeCost = 0;
  for (const rubric of c.judge) {
    const g = await gradeJudge(deps, rubric, {
      taskId: made.id,
      result: snap.result,
      requestedBy: `evals:${runId}`,
      leftUsd: left - snap.costUsd - judgeCost,
    });
    judgeCost += g.costUsd;
    grades.push(g);
  }

  for (const g of grades) {
    record({
      caseId: c.id,
      trial,
      taskId: made.id,
      dimension: g.dim,
      verdict: g.verdict,
      value: g.value ?? null,
      grader: g.grader,
      reason: g.reason,
      judgeModel: g.judgeModel ?? null,
      resultHash: g.resultHash ?? null,
    });
  }
  const verdict = trialVerdict(grades.map((g) => g.verdict));
  const notPassed = grades
    .filter((g) => g.verdict !== "pass")
    .map((g) => g.dim);
  record({
    caseId: c.id,
    trial,
    taskId: made.id,
    dimension: "trial",
    verdict,
    value: snap.costUsd,
    grader: "runner",
    reason:
      verdict === "pass"
        ? null
        : `${notPassed.join(", ")} did not pass; workspace kept at ${ws.path}`,
  });
  // A run that ends on its budget or an error may record no cost, so a trial
  // that did not complete counts its budget at least, as a judge task (ADR 0185).
  const costUsd =
    judgeCost +
    (snap.state === "completed"
      ? snap.costUsd
      : Math.max(snap.costUsd, made.budgetUsd ?? asked));
  if (verdict === "pass") {
    await deps.workspaces.cleanup(ws, workdir);
    return { verdict, costUsd };
  }
  return { verdict, costUsd, kept: ws.path };
}

/** A `judge:` rubric of a case: one judge call on the trial's task; unknown when no judge is configured. */
async function gradeJudge(
  deps: RunnerDeps,
  rubric: string,
  req: {
    taskId: string;
    result: string | null;
    requestedBy: string;
    leftUsd: number;
  },
): Promise<JudgeGrade> {
  if (!deps.judge) {
    return {
      dim: rubric,
      grader: `judge:${rubric}`,
      verdict: "unknown",
      reason: "no judge configured",
      cached: false,
      costUsd: 0,
      created: false,
      judgeModel: null,
      resultHash: null,
    };
  }
  return judgeItem(
    {
      store: deps.store,
      tasks: deps.tasks,
      judge: deps.judge,
      judgeTimeoutMs: deps.judgeTimeoutMs ?? DEFAULT_JUDGE_TIMEOUT_MS,
    },
    { ...req, rubric, dim: rubric },
  );
}

/** A `run` check: the command in the task's worktree, through the gate; exit 0 passes. */
async function gradeRun(
  deps: RunnerDeps,
  target: string,
  dim: string,
  command: string,
  workdir: string | null,
): Promise<Grade> {
  const base = { dim, grader: "code:run" };
  if (!workdir) {
    return {
      ...base,
      verdict: "unknown",
      reason: "the task left no workspace to run in",
    };
  }
  const out = await deps.commands.run(target, command, workdir);
  if (!out.allowed) {
    return { ...base, verdict: "fail", reason: `not allowed: ${out.reason}` };
  }
  if (out.exitCode === 0) {
    return { ...base, verdict: "pass", value: 0, reason: `${command}: exit 0` };
  }
  return {
    ...base,
    verdict: "fail",
    ...(out.exitCode !== null && { value: out.exitCode }),
    reason: `${command}: exit ${out.exitCode ?? "none"}\n${out.output}`.trim(),
  };
}
