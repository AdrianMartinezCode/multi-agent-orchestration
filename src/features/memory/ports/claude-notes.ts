// The human's Claude Code notes for a repo, read-only (ADR 0151). The feature
// code holds no `node:fs`; `adapters/claude-fs.ts` implements this and `main/`
// wires it. The note types are in `domain/claude.ts`, which builds them.
import type { ClaudeNotes } from "../domain/claude.ts";

export type {
  ClaudeIndexEntry,
  ClaudeNote,
  ClaudeNotes,
} from "../domain/claude.ts";

export interface ClaudeNotesSource {
  /** `<config dir>/projects`, the folder holding every repo's notes. */
  projectsDir: string;
  /** The repo's notes; never throws, and a missing folder is `exists: false`. */
  notesFor(repo: string): ClaudeNotes;
}
