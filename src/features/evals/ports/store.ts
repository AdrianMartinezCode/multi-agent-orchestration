// What a scorecard reads (ADR 0162 §2): plain rows, one per scored task, taken
// from the tables the core already has. Turning them into weeks and rates is
// app/scorecard.ts; the SQL is adapters/sqlite.ts.
import type { AgentId } from "../../../core/domain/types.ts";
import type { FactRating } from "../domain/calibration.ts";
import type { Split, TrajectoryStep } from "../domain/judge.ts";
import type { LabelEvidence } from "../domain/labelling.ts";
import type { RunRecord } from "../domain/run-view.ts";

/** What a scorecard covers: one agent's tasks, or a team's task trees. */
export type ScorecardScope =
  | { kind: "agent"; id: AgentId }
  | { kind: "team"; id: string };

export type { FactRating };

/**
 * One scored task: the agent's own task, or for a team the root of a tree.
 * Counts marked "unit" cover the task itself for an agent and the whole tree
 * for a team; "tree" counts always cover the task and its descendants.
 */
export type ScorecardFact = {
  id: string;
  agent: AgentId;
  /** The task's state (`submitted` ... `canceled`). */
  state: string;
  createdAt: string;
  updatedAt: string;
  /**
   * The task's own cost, which already holds its descendants' (ADR 0067). A
   * team's is the root's; trees are never summed.
   */
  costUsd: number;
  /** The requester's rating, else the latest one; null when unrated. */
  rating: FactRating | null;
  /**
   * The rating read from the human's reaction (ADR 0172), only when the task has
   * no explicit rating; null otherwise. Never part of `rating`.
   */
  autoRating: FactRating | null;
  /**
   * The verifier or reviewer task that judged this one on the first try: its
   * state and result. Null when this is a rework, a checker, has no parent, or
   * no final checker came after it.
   */
  check: { state: string; result: string | null } | null;
  /** Unit: audit denials, `run.timeout` and `run.stalled` events, retried messages. */
  denials: number;
  timeouts: number;
  stalls: number;
  retries: number;
  /** Unit: committed turns of each task's own agent, and their tool calls. */
  turns: number;
  toolCalls: number;
  /** Tree: tasks including this one; their depths added up and the deepest. */
  treeSize: number;
  depthSum: number;
  maxDepth: number;
  /** Tree: tasks beyond the first of each agent. */
  rework: number;
  /** Tree: questions and approvals asked in the tree's threads. */
  questions: number;
  approvals: number;
};

/** One suite run (`eval_runs`, ADR 0162 §6); the run view shows it as it is. */
export type { RunRecord };

/** Who is still to hear how a run ended (`eval_run_waits`, ADR 0198). */
export type RunWait = {
  runId: string;
  /** The thread the run was started from: a task's or any other. */
  thread: string;
  /** The agent that started it. */
  agent: string;
};

/** One grader's verdict on one dimension of one trial (`eval_results`). */
export type ResultRecord = {
  id: string;
  runId: string | null;
  caseId: string;
  trial: number;
  /** "" for a trial that never became a task. */
  taskId: string;
  dimension: string;
  verdict: "pass" | "fail" | "unknown";
  value: number | null;
  grader: string;
  reason: string | null;
  createdAt: string;
  /** For a judge grade: the model that answered, and the hash of the result it judged (the cache keys). */
  judgeModel: string | null;
  resultHash: string | null;
};

/** A judge row of a real task (a row of no run), for the stale sample (ADR 0183). */
export type RealJudgeRow = Pick<
  ResultRecord,
  "taskId" | "dimension" | "grader" | "verdict"
>;

/** A label as written (`eval_labels`): one per task, rubric and labeller. */
export type LabelRecord = {
  id: string;
  taskId: string;
  rubric: string;
  verdict: "pass" | "fail";
  /** `human`, an agent id or `external:<name>`. */
  by: string;
  split: Split;
  at: string;
  /** For an agent label: the rubric version it was made against, and the model that made it. */
  rubricSha?: string;
  model?: string;
};

/**
 * The label that counts for one task and rubric: the human's, else the latest
 * written, else for `overall` the task's rating (`by: feedback:<rater>`). The
 * split is worked out from the task id.
 */
export type ResolvedLabel = Omit<LabelRecord, "id"> & {
  /**
   * For an agent's `overall` label: the task's rating label, which counts
   * instead of the agent's in calibration.
   */
  rating?: Omit<LabelRecord, "id">;
};

export type { LabelEvidence };

export type LabelJobState =
  | "working"
  | "labelled"
  | "unsure"
  | "failed"
  | "retried";

/**
 * One labelling attempt (`eval_label_jobs`): the item (task, rubric at one
 * version), the task that labels it and, once it ends, what it answered. An
 * `unsure` answer lives here and writes no label.
 */
export type LabelJob = {
  id: string;
  taskId: string;
  rubric: string;
  rubricSha: string;
  attempt: number;
  labelTaskId: string;
  state: LabelJobState;
  verdict: "pass" | "fail" | "unsure" | null;
  rationale: string | null;
  evidence: LabelEvidence[];
  error: string | null;
  model: string | null;
  createdAt: string;
  endedAt: string | null;
};

/** The single settings row of the labelling dispatcher (`eval_labelling`); it starts off. */
export type LabellingSettings = {
  enabled: boolean;
  maxRunning: number;
  dailyUsd: number;
  taskUsd: number;
};

/** The latest answer of one judge (a rubric at one version, one model) on one task. */
export type JudgedItem = {
  taskId: string;
  /** The agent that ran the task. */
  agent: string;
  rubric: string;
  rubricSha: string;
  judgeModel: string;
  verdict: "pass" | "fail" | "unknown";
  reason: string | null;
  at: string;
};

/** A completed real task the weekly sampler may judge. */
export type SampleCandidate = {
  id: string;
  agent: string;
  team: string | null;
  createdAt: string;
  requestedBy: string;
  result: string | null;
  /** The task has any feedback. */
  rated: boolean;
};

/**
 * A real task's newest pass or fail judge row of one dimension (a row of no
 * run), for the scorecard's judge tiles.
 */
export type SampledGrade = {
  taskId: string;
  /** When the task was created, which buckets it into a week. */
  taskCreatedAt: string;
  dimension: string;
  /** `judge:<rubric>@<sha>`. */
  grader: string;
  judgeModel: string;
  verdict: "pass" | "fail" | "unknown";
};

/** A failure the evals team labelled in one task (`eval_findings`, ADR 0162 §6). */
export type FindingRecord = {
  id: string;
  taskId: string;
  /** An agent id or `team:<id>`. */
  target: string;
  label: string;
  note: string | null;
  /** The agent that recorded it. */
  by: string;
  at: string;
};

export type ProposalStatus =
  | "proposed"
  | "approved"
  | "rejected"
  | "landed"
  | "confirmed"
  | "refuted";

/** One change proposed for an agent or team (`eval_proposals`, ADR 0162 §6). */
export type ProposalRecord = {
  id: string;
  target: string;
  /** Finding ids it answers. */
  findings: string[];
  change: string;
  /** Run ids that show the problem. */
  evidence: string[];
  status: ProposalStatus;
  /** The task that carries the change out. */
  taskId: string | null;
  beforeRun: string | null;
  afterRun: string | null;
  outcome: string | null;
  createdAt: string;
  updatedAt: string;
};

/** What a re-run decided about a proposal. */
export type ProposalOutcome = {
  status: "confirmed" | "refuted";
  afterRun: string;
  outcome: string;
  updatedAt: string;
};

export const REPORT_KINDS = [
  "bug",
  "bad-decision",
  "suspicious",
  "regression",
  "other",
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export type ReportStatus = "open" | "investigating" | "closed";
export const REPORT_VERDICTS = [
  "confirmed",
  "not-reproduced",
  "one-off",
  "not-an-agent-problem",
] as const;
export type ReportVerdict = (typeof REPORT_VERDICTS)[number];
export const REPORT_SEVERITIES = ["low", "medium", "high"] as const;
export type ReportSeverity = (typeof REPORT_SEVERITIES)[number];

/** Something someone saw go wrong in an agent or team (`eval_reports`, ADR 0173). */
export type ReportRecord = {
  /** `rp_...` */
  id: string;
  /** An agent id or `team:<id>`. */
  target: string;
  /** Tasks that show it. */
  tasks: string[];
  kind: ReportKind;
  what: string;
  expected: string | null;
  /** `human`, `system`, `external:<name>` or an agent id. */
  reporter: string;
  /** The dedupe key of a signal the daily check found. */
  signal: string | null;
  /** The task an agent reporter filed it from. */
  fromTask: string | null;
  /** Where an agent reporter hears the verdict. */
  replyThread: string | null;
  status: ReportStatus;
  /** The eval-investigate task, once there is one. */
  investigationTask: string | null;
  verdict: ReportVerdict | null;
  severity: ReportSeverity | null;
  summary: string | null;
  createdAt: string;
  closedAt: string | null;
};

/** What closing a report records. */
export type ReportClose = {
  verdict: ReportVerdict;
  severity: ReportSeverity | null;
  summary: string;
  closedAt: string;
};

/** What happened in one trial's task (and its subtasks for a team). */
export type TaskCounts = {
  denials: number;
  timeouts: number;
  stalls: number;
  retries: number;
  turns: number;
  questions: number;
};

export interface EvalsStore {
  createRun(run: RunRecord): void;
  finishRun(
    id: string,
    end: { status: string; costUsd: number; endedAt: string },
  ): void;
  /** Every run whose status is still `running`. */
  runningRuns(): RunRecord[];
  /** Marks a run `interrupted`: its process died before it finished. */
  interruptRun(id: string, endedAt: string): void;
  getRun(id: string): RunRecord | null;
  /** Records that the run's end is to be told in a thread. */
  addRunWait(wait: RunWait): void;
  /** Removes and returns the run's wait; null when it was told already or never asked for. */
  takeRunWait(runId: string): RunWait | null;
  /** The waits not told yet, of one thread or of all. */
  runWaits(thread?: string): RunWait[];
  /** Runs, newest first, of one target or of all. */
  listRuns(target?: string): RunRecord[];
  addResult(result: ResultRecord): void;
  /**
   * The latest pass or fail row of this grader (`judge:<rubric>@<sha>`) on this
   * task, by this model, for a result with this hash; null when none. An
   * `unknown` row is never a hit.
   */
  cachedVerdict(
    grader: string,
    taskId: string,
    judgeModel: string,
    resultHash: string,
  ): ResultRecord | null;
  /** A run's results, by trial then dimension. */
  results(runId: string): ResultRecord[];
  /**
   * The counts of one trial's task: its own, or with every subtask under it
   * when `tree` (a team's trial).
   */
  taskCounts(taskId: string, tree: boolean): TaskCounts;
  /**
   * The scored tasks of `scope`, oldest first, created at or after `since`
   * when given. A task in `eval_results` is left out, and a team's tree with
   * it. `evalTasks` is `evalTaskIds()` when the caller has it already.
   */
  scorecardFacts(
    scope: ScorecardScope,
    since?: string,
    evalTasks?: readonly string[],
  ): ScorecardFact[];
  /** Every task of an eval run, with all tasks below it: the ones no scorecard counts. */
  evalTaskIds(): string[];
  /**
   * Completed tasks created at or after `since`, oldest first, that the weekly
   * sampler may judge: none requested by an eval run, none of `eval-judge`.
   * `target` is an agent id or `team:<id>`.
   */
  sampleTasks(since: string, target?: string): SampleCandidate[];
  /** Every judge row of a real task, oldest first. */
  realJudgeRows(): RealJudgeRow[];
  /**
   * The latest judge row of each real task, dimension, rubric version and model
   * (rows of no run), for the tasks of `scope` created at or after `since`.
   */
  sampledGrades(scope: ScorecardScope, since?: string): SampledGrade[];
  /** Writes a label; the same task, rubric and labeller replace the earlier one. */
  addLabel(label: LabelRecord): void;
  /**
   * The resolved label of each task and rubric (of one rubric when named).
   * Feedback counts for `overall` only, read now and never copied: good is
   * pass, bad is fail, mixed has no label.
   */
  labels(rubric?: string): ResolvedLabel[];
  labellingSettings(): LabellingSettings;
  /** Changes the fields given and returns the settings now. */
  setLabellingSettings(patch: Partial<LabellingSettings>): LabellingSettings;
  /** Every labelling attempt, oldest first. */
  labelJobs(): LabelJob[];
  /** Throws when the task, rubric, version and attempt already have a job. */
  insertLabelJob(job: LabelJob): void;
  updateLabelJob(
    id: string,
    patch: Partial<
      Pick<
        LabelJob,
        | "state"
        | "verdict"
        | "rationale"
        | "evidence"
        | "error"
        | "model"
        | "endedAt"
      >
    >,
  ): void;
  /** The job whose labelling task is `labelTaskId`, or null. */
  labelJobByTask(labelTaskId: string): LabelJob | null;
  /** What the tasks requested by `evals:label` cost, created at or after `sinceIso`. */
  /**
   * What the labelling tasks made since then count against the daily cap: their
   * cost, and at least the budget of one that failed or was canceled.
   */
  labellingSpend(sinceIso: string): number;
  /**
   * The latest judge row of each task, rubric, rubric version and model
   * (`eval_results` where the grader is `judge:<rubric>@<sha>`), oldest first.
   */
  judgedItems(filter: { rubric?: string; taskId?: string }): JudgedItem[];
  /** The task's rating, as the scorecard reads it: the requester's, else the latest. */
  taskRating(taskId: string): FactRating | null;
  taskExists(taskId: string): boolean;
  /**
   * The tool calls of a task's thread with the gate's decision on each, oldest
   * first (the audit rows the Gate view reads, ADR 0153); turn checks are left out.
   */
  trajectory(thread: string): TrajectoryStep[];
  addFinding(finding: FindingRecord): void;
  /** Findings, newest first; `since` is an ISO time, `limit` caps the list. */
  findings(filter: {
    target?: string;
    label?: string;
    since?: string;
    limit?: number;
  }): FindingRecord[];
  addProposal(proposal: ProposalRecord): void;
  getProposal(id: string): ProposalRecord | null;
  /** Sets the status, the run that decided it and the outcome text. */
  setProposalOutcome(id: string, outcome: ProposalOutcome): void;
  /** Proposals, newest first. */
  listProposals(filter?: {
    target?: string;
    status?: ProposalStatus;
  }): ProposalRecord[];
  addReport(report: ReportRecord): void;
  getReport(id: string): ReportRecord | null;
  /** Reports, newest first; `limit` caps the list. */
  reports(filter: {
    target?: string;
    status?: ReportStatus;
    reporter?: string;
    limit?: number;
  }): ReportRecord[];
  /** The reports on `target` made at or after `since` (an ISO time), oldest first. */
  reportsSince(target: string, since: string): ReportRecord[];
  /** The reports an agent filed from one task, oldest first. */
  reportsFromTask(taskId: string): ReportRecord[];
  /**
   * The investigation task of a report still investigating on `target` whose
   * task has not ended; null when none.
   */
  openInvestigation(target: string): string | null;
  /**
   * Moves the reports on `target` still investigating under a task that has
   * ended to `taskId`; answers their ids, oldest first.
   */
  relinkStale(target: string, taskId: string): string[];
  /** Links reports to an investigation task and marks them investigating. */
  setInvestigation(ids: string[], taskId: string): void;
  /**
   * Closes the report and every other open or investigating report that shares
   * its investigation task; answers the ids it closed, oldest first.
   */
  closeReports(id: string, close: ReportClose): string[];
  /** A report with this signal key was made at or after `since` (an ISO time). */
  signalSeen(signal: string, since: string): boolean;
  /**
   * Who requested the root of the task's tree; null when the task does not
   * exist. A tree of an eval trial has a requester `evals:<run>`.
   */
  rootRequester(taskId: string): string | null;
  /** Writes what the team concluded from a run (`eval_runs.conclusions`). */
  setConclusions(runId: string, text: string): void;
  /** When each run started and what it cost, oldest first, from `since` (an ISO time) on. */
  runCosts(since?: string): { startedAt: string; costUsd: number }[];
}

/** What code that reads evals data takes: the evals repository, under the name callers use. */
export type EvalsRepos = { readonly evals: EvalsStore };

// The feature adds its repository to the store port; core never names it.
declare module "../../../ports/store/store.ts" {
  interface FeatureRepositories extends EvalsRepos {}
}
