// What the suite runner needs from outside (ADR 0162 §2, §4): git, trial
// workspaces, the task service and commands. Time and ids are the core's
// `Clock` and `Ids` ports. The runner is app/runner.ts; adapters/ has the real ones.
import type { EvalCase, Workspace } from "../domain/case.ts";
import type { EvalItem } from "../domain/judge.ts";
import type { Rubric } from "../domain/rubric.ts";

/** A trial's own repo: a fresh one-commit repo from a fixture, or a worktree of a repo at a ref. */
export type TrialWorkspace = {
  /** The repo top the trial's task works in. */
  path: string;
  /** The commit the trial starts at: what a diff is read against. */
  baseSha: string;
  /** The repo a `repo:` workspace is a worktree of. */
  source?: string;
};

export interface EvalWorkspaces {
  /** A fresh workspace for one trial; throws with the reason when it cannot be made. */
  create(req: {
    runId: string;
    caseId: string;
    trial: number;
    workspace: Workspace;
  }): Promise<TrialWorkspace>;
  /**
   * Removes the workspace and the worktree the task's agent made in it
   * (`taskWorkdir`, none when it never ran). Never throws.
   */
  cleanup(ws: TrialWorkspace, taskWorkdir: string | null): Promise<void>;
}

/**
 * The cases of `target` at a git ref of the server repository, with the commit
 * and the tree they came from; the error says why the ref could not be read.
 */
export type CasesAt = (
  ref: string,
  target: string,
) => { cases: EvalCase[]; sha: string; tree: string } | { error: string };

export interface EvalGit {
  /**
   * The commit the repo of `dir` is at (what its case files are read from), its
   * tree, and whether `dir` holds uncommitted changes (ADR 0168 §2).
   */
  version(dir: string): {
    sha: string | null;
    tree?: string | null;
    dirty: boolean;
  };
  /** Paths changed in `dir` against `baseSha`: commits, edits and new files. */
  changedFiles(dir: string, baseSha: string): Promise<string[]>;
}

export type TaskSnapshot = {
  state: string;
  result: string | null;
  costUsd: number;
};

export interface EvalTasks {
  /**
   * A task to `target` (`team:<id>` goes to the lead) as `requestedBy`, working
   * in `workspace`; `budgetUsd` caps it. The answer's `budgetUsd` is what the
   * task got (the target's own cap can be lower). An error is the reason the
   * task service refused.
   */
  create(req: {
    target: string;
    input: string;
    /** None for a native target such as the judge: it has no worktree. */
    workspace?: string;
    budgetUsd?: number;
    requestedBy: string;
  }): Promise<{ id: string; budgetUsd?: number } | { error: string }>;
  /** The task once it is final, or as it stands after `timeoutMs`. */
  waitFinal(id: string, timeoutMs: number): Promise<TaskSnapshot>;
  cancel(id: string): Promise<void>;
  /** The worktree the task's agent worked in, or null when it never ran. */
  workdir(id: string): string | null;
}

/** What the judge grader needs besides the task port: the rubrics and the judge's model. */
export interface EvalJudge {
  /** The rubric `name`, or null when no file has it. */
  rubric(name: string): Rubric | null;
  /** The model `eval-judge` runs on, by its name in config/models.json; a cache key. */
  model(): string;
  /** The item the judge reads, untrimmed, or why it cannot be built. */
  item(taskId: string, rubric: string): { item: EvalItem } | { error: string };
}

export type CommandOutcome =
  | { allowed: false; reason: string }
  | { allowed: true; exitCode: number | null; output: string };

export interface EvalCommands {
  /**
   * Asks the gate whether `command` may run for `target` (`eval_check`), and
   * runs it in `cwd` when it may. The output is the tail of what it printed.
   */
  run(target: string, command: string, cwd: string): Promise<CommandOutcome>;
}
