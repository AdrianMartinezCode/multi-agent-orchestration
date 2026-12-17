// The `## Memory` section of an agent's context (ADR 0125, 0132): role notes,
// plus the turn's project notes when the turn has a workspace.
import type { AgentSpec } from "../../../core/domain/types.ts";
import type { TurnContext } from "../../types.ts";
import { claudeNotes } from "./claude.ts";
import { claudeMemory } from "./claude-field.ts";
import { memoryDir } from "./names.ts";
import { renderClaudeNotes, renderMemory } from "./render.ts";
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
  // Only an agent with `claude_memory: read` sees the human's notes (ADR 0151).
  const claude =
    repo !== null && claudeMemory(spec)
      ? renderClaudeNotes(claudeNotes().notesFor(repo))
      : "";
  if (!block) return "";
  return claude ? `## Memory\n${block}\n\n${claude}` : `## Memory\n${block}`;
}
