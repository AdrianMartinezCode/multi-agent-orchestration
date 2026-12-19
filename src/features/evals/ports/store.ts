// What a scorecard reads (ADR 0162 §2): plain rows, one per scored task, taken
// from the tables the core already has. Turning them into weeks and rates is
// app/scorecard.ts; the SQL is adapters/sqlite.ts.
import type { AgentId } from "../../../core/domain/types.ts";

/** What a scorecard covers: one agent's tasks, or a team's task trees. */
export type ScorecardScope =
  | { kind: "agent"; id: AgentId }
  | { kind: "team"; id: string };

export type FactRating = "good" | "mixed" | "bad";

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

/** One suite run (`eval_runs`, ADR 0162 §6). */
export type RunRecord = {
  id: string;
  /** An agent id or `team:<id>`. */
  target: string;
  /** `regression`, `capability` or `holdout`. */
  suite: string;
  /** The kind of the suite's cases. */
  kind: "regression" | "capability";
  /** The last commit that touched the target's folder, and whether it has uncommitted changes. */
  gitSha: string | null;
  dirty: boolean;
  /** Trials per case the run asked for. */
  trials: number;
  /** `running`, `completed`, `stopped` (run budget spent) or `error`. */
  status: string;
  costUsd: number;
  createdBy: string;
  startedAt: string;
  endedAt: string | null;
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
  getRun(id: string): RunRecord | null;
  addResult(result: ResultRecord): void;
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
   * it.
   */
  scorecardFacts(scope: ScorecardScope, since?: string): ScorecardFact[];
}

/** What code that reads evals data takes: the evals repository, under the name callers use. */
export type EvalsRepos = { readonly evals: EvalsStore };

// The feature adds its repository to the store port; core never names it.
declare module "../../../ports/store/store.ts" {
  interface FeatureRepositories extends EvalsRepos {}
}
