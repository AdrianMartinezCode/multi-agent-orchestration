// The wire types of `GET /api/memory` (ADR 0151), named as the Memory view
// (ADR 0152) uses them. All come from the server's contract.
import type { ClaudeNote, ClaudeNotes, MemoryOverview } from "./wire.ts";

export type {
  ClaudeIndexEntry,
  ClaudeNote,
  MemoryOverview,
  MemoryTopicView,
} from "./wire.ts";

/** A note's `type` from its frontmatter; null when the file has none. */
export type ClaudeNoteType = ClaudeNote["type"];

/** The human's Claude Code notes for one repo. */
export type ClaudeMemory = ClaudeNotes;

/**
 * An edit or delete an outside session proposed to one note, waiting for the
 * human (ADR 0169); the shape `GET /api/memory/changes` returns.
 */
export type MemoryChange = {
  id: string;
  agent: string;
  scope: "role" | "project";
  projectKey: string | null;
  topic: string;
  noteId: string;
  op: "edit" | "delete";
  oldText: string;
  /** Null for a delete. */
  newText: string | null;
  proposedBy: string;
  proposedAt: string;
  status: "pending" | "applied" | "rejected" | "replaced" | "stale";
  decidedBy: string | null;
  decidedAt: string | null;
  reason: string | null;
};

/** One project of the overview: each agent's topics, then the Claude notes. */
export type MemoryProject = MemoryOverview["projects"][number];
