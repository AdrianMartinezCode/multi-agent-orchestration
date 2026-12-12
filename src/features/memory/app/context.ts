// The `## Memory` section of an agent's context (ADR 0125, 0132): role notes,
// plus the turn's project notes when the turn has a workspace.
import type { AgentSpec } from "../../../core/domain/types.ts";
import type { TurnContext } from "../../types.ts";
import { memoryDir } from "./names.ts";
import { renderMemory } from "./render.ts";
import { projectOf } from "./scope.ts";

/** The section, or "" when the block is blank; no turn means no project. */
export function memoryContext(spec: AgentSpec, turn: TurnContext): string {
  const repo =
    turn.store && turn.thread !== null
      ? projectOf(turn.store, spec, turn.thread)
      : null;
  const block = renderMemory(
    memoryDir(turn.memoryRoot, spec.id),
    spec.dir,
    repo,
  ).trim();
  return block ? `## Memory\n${block}` : "";
}
