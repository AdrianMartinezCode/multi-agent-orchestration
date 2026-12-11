// Which project a turn's memory is for (ADR 0125): the same repo the turn
// works on, so the prompt and the tools always agree.
import { workspaceOf } from "../../claude/workdir.ts";
import type { Store } from "../../store.ts";
import type { AgentSpec } from "../../types.ts";
import { memoryDir } from "./names.ts";
import { renderMemory } from "./render.ts";

/** The repo of this turn's project notes, or null when it has none. */
export function projectOf(
  store: Store,
  spec: Pick<AgentSpec, "id" | "workspace">,
  thread: string,
): string | null {
  return workspaceOf(store, spec, thread)?.repo ?? null;
}

/** `spec` with its memory block for this turn: role and this project's notes. */
export function withProjectMemory(
  spec: AgentSpec,
  store: Store,
  thread: string,
  memoryRoot: string,
): AgentSpec {
  return {
    ...spec,
    memory: renderMemory(
      memoryDir(memoryRoot, spec.id),
      spec.dir,
      projectOf(store, spec, thread),
    ),
  };
}
