// Where a Claude agent's turn runs: the worktree of the repo its task names
// (ADR 0073), else of its default workspace (ADR 0024, 0051).

import { workspaceOf } from "../../core/app/task-workspace.ts";
import type { AgentSpec } from "../../core/domain/types.ts";
import type { Repositories } from "../../ports/store/store.ts";
import { ensureWorktree } from "../git/worktree.ts";

/**
 * The worktree the turn runs in, created on first use. A task's own folder
 * always gets a worktree per thread; otherwise only instantiated agents do.
 */
export function turnWorkdir(
  store: Pick<Repositories, "tasks">,
  spec: AgentSpec,
  thread: string,
  worktreesDir: string,
): string {
  const ws = workspaceOf(store, spec, thread);
  if (!ws) {
    throw new Error(
      `agent '${spec.id}' has no default workspace; hand it a task that names one`,
    );
  }
  const perThread = ws.ownWorktree || spec.kind === "instantiated";
  return ensureWorktree(
    spec.id,
    ws.repo,
    worktreesDir,
    perThread ? thread : undefined,
  );
}
