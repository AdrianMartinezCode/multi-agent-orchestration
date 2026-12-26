// The runner's task and command ports over the real task service and gate
// (ADR 0162 §2, §4). A trial is a task created as `evals:<run>`; a case's
// command goes through the gate as `eval_check(Target, Cmd)` before it runs.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { worktreeName } from "../../../adapters/git/worktree.ts";
import {
  cancelTask,
  createTask,
  TaskError,
  type TaskServiceDeps,
  waitForFinal,
} from "../../../core/app/task-service.ts";
import { describeDecision } from "../../../core/domain/gate.ts";
import { isFinal } from "../../../core/domain/task.ts";
import type { Gate } from "../../../ports/gate.ts";
import { evalCheckAction } from "../app/check-action.ts";
import type {
  CommandOutcome,
  EvalCommands,
  EvalTasks,
} from "../ports/runner.ts";

/** How long one wait on a task lasts before the runner looks at the deadline again. */
const WAIT_SLICE_SECONDS = 20;

/** The service's reasons come as `TaskError`; anything else is a bug and goes up. */
const reason = (err: unknown) => {
  if (err instanceof TaskError) return err.message;
  throw err;
};

export function evalTasks(
  deps: TaskServiceDeps,
  worktreesDir: string,
): EvalTasks {
  const requester = (id: string) => deps.store.tasks.get(id)?.requestedBy ?? "";
  return {
    async create(req) {
      try {
        const task = await createTask(deps, req.requestedBy, {
          agent: req.target,
          input: req.input,
          ...(req.workspace !== undefined && { workspace: req.workspace }),
          ...(req.budgetUsd !== undefined && { budgetUsd: req.budgetUsd }),
        });
        return {
          id: task.id,
          ...(task.budgetUsd !== undefined && { budgetUsd: task.budgetUsd }),
        };
      } catch (err) {
        return { error: reason(err) };
      }
    },

    async waitFinal(id, timeoutMs) {
      const deadline = deps.clock.now() + timeoutMs;
      const caller = requester(id);
      for (;;) {
        const left = Math.ceil((deadline - deps.clock.now()) / 1000);
        const task = await waitForFinal(
          deps,
          caller,
          id,
          Math.max(0, Math.min(WAIT_SLICE_SECONDS, left)),
        );
        if (isFinal(task.state) || deps.clock.now() >= deadline) {
          return {
            state: task.state,
            result: task.result ?? null,
            costUsd: task.costUsd,
          };
        }
      }
    },

    async cancel(id) {
      try {
        await cancelTask(deps, requester(id), id);
      } catch (err) {
        reason(err);
      }
    },

    workdir(id) {
      const task = deps.store.tasks.get(id);
      if (!task) return null;
      const path = join(
        worktreesDir,
        worktreeName(task.agent, task.thread).folder,
      );
      return existsSync(join(path, ".git")) ? path : null;
    },
  };
}

const run = promisify(execFile);

/** What a command may print into a result row. */
const TAIL_CHARS = 2000;
/** A case's command may not run longer than this. */
const COMMAND_TIMEOUT_MS = 10 * 60 * 1000;

/** The caller the gate sees for a case's commands; the rule reads its `evals:` prefix. */
const CHECK_CALLER = "evals:check";

export function evalCommands(gate: Gate): EvalCommands {
  return {
    async run(target, command, cwd): Promise<CommandOutcome> {
      const action = evalCheckAction(target, command);
      const decision = await gate({ agent: CHECK_CALLER, action });
      if (decision.decision !== "allow") {
        return { allowed: false, reason: describeDecision(decision) };
      }
      const squashed = (action as unknown as { command: string }).command;
      try {
        const { stdout, stderr } = await run("sh", ["-c", squashed], {
          cwd,
          encoding: "utf8",
          timeout: COMMAND_TIMEOUT_MS,
          maxBuffer: 10 * 1024 * 1024,
        });
        return {
          allowed: true,
          exitCode: 0,
          output: (stdout + stderr).slice(-TAIL_CHARS),
        };
      } catch (err) {
        const e = err as {
          code?: number | string;
          stdout?: string;
          stderr?: string;
          message: string;
        };
        return {
          allowed: true,
          exitCode: typeof e.code === "number" ? e.code : null,
          output: ((e.stdout ?? "") + (e.stderr ?? "") || e.message).slice(
            -TAIL_CHARS,
          ),
        };
      }
    },
  };
}
