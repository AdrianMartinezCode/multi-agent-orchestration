// STUB: the wire types of `GET /api/memory` (ADR 0151, task t_423a8288).
// They were not on main when the Memory view was built (ADR 0152), so this file
// restates the contract as it was described. When `src/contract/` has the real
// types, delete this file and re-export them from `wire.ts`; the view reads
// them only through this module.
import type { AgentDetails } from "./wire.ts";

/** One topic of an agent, the same shape the agent details show (ADR 0125). */
export type MemoryTopicView = AgentDetails["memory"]["role"][number];

export type ClaudeNoteType = "user" | "feedback" | "project" | "reference";

/** One line of the human's Claude Code `MEMORY.md` index. */
export type ClaudeIndexEntry = { title: string; file: string; hook: string };

/** One Claude Code note file, read-only. */
export type ClaudeNote = {
  file: string;
  name: string;
  description: string;
  type: ClaudeNoteType;
  body: string;
  modified: string | null;
};

/** The human's Claude Code notes for one repo. */
export type ClaudeMemory = {
  /** Where they live, `~/.claude/projects/<dir>/memory`. */
  dir: string;
  index: ClaudeIndexEntry[];
  notes: ClaudeNote[];
};

export type MemoryProject = {
  /** The folder key in each agent's memory; a fork has a hash suffix. */
  key: string;
  /** The repo path; null when it is not known. */
  path: string | null;
  /** Each agent's topics for this project, only agents that have some. */
  agents: { agent: string; topics: MemoryTopicView[] }[];
  /** Null when Claude Code has no memory for the repo. */
  claude: ClaudeMemory | null;
};

/** `GET /api/memory`. */
export type MemoryOverview = {
  projects: MemoryProject[];
  /** Each agent's role topics, only agents that have some. */
  roles: { agent: string; topics: MemoryTopicView[] }[];
};
