// Which project a turn's memory is for (ADR 0125): the same repo the turn
// works on, so the prompt and the tools always agree.
import { workspaceOf } from "../../../core/app/task-workspace.ts";
import type { AgentSpec } from "../../../core/domain/types.ts";
import type { Repositories } from "../../../ports/store/store.ts";

/** The repo of this turn's project notes, or null when it has none. */
export function projectOf(
  store: Pick<Repositories, "tasks">,
  spec: Pick<AgentSpec, "id" | "workspace">,
  thread: string,
): string | null {
  return workspaceOf(store, spec, thread)?.repo ?? null;
}
