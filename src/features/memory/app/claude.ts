// The human's Claude Code notes as the memory feature uses them (ADR 0151):
// the bound source, and the `recall(claude)` tool. Nothing here writes.
import { checkClaudeTopic } from "../domain/claude.ts";
import type { ClaudeNotesSource } from "../ports/claude-notes.ts";

let current: ClaudeNotesSource | undefined;

/** Binds the disk access; `main/` calls it once with the file adapter. */
export function bindClaudeNotes(source: ClaudeNotesSource): void {
  current = source;
}

/** The bound source; throws when `main/` has not wired it. */
export function claudeNotes(): ClaudeNotesSource {
  if (!current) {
    throw new Error("claude notes are not wired: call wireFeatures() first");
  }
  return current;
}

/** `recall(scope: "claude", topic)` for the turn's repo: one note, or an `error:` text. */
export function recallClaude(repo: string, topic: string): string {
  const checked = checkClaudeTopic(topic);
  if ("error" in checked) return `error: ${checked.error}`;
  const notes = claudeNotes().notesFor(repo);
  const note = notes.notes.find((n) => n.file === checked.file);
  if (!note) {
    const files = notes.notes.map((n) => n.file).join(", ") || "none";
    return `error: no claude note '${checked.file}'; notes: ${files}`;
  }
  return [
    `claude note ${note.file}${note.type ? ` (${note.type})` : ""}: ${note.description}`,
    "",
    note.body,
  ].join("\n");
}
