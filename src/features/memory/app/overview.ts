// Every agent's notes grouped by project, with the human's Claude Code notes
// next to them (ADR 0151). Reads only.
import { resolve } from "node:path";
import type { ClaudeNotes } from "../ports/claude-notes.ts";
import { claudeNotes } from "./claude.ts";
import { memoryDir, sanitizeKey } from "./names.ts";
import { type MemoryTopicView, memoryView } from "./view.ts";

export type MemoryOverview = {
  /** The agents' memory root. */
  root: string;
  /** The folder holding the Claude notes of every repo. */
  claudeDir: string;
  /** Agents with role topics. */
  roles: { agent: string; topics: MemoryTopicView[] }[];
  /** `path` is null for a folder without a `.path` file. */
  projects: {
    path: string | null;
    key: string;
    agents: { agent: string; key: string; topics: MemoryTopicView[] }[];
    /** Null when Claude Code keeps no notes for the repo. */
    claude: ClaudeNotes | null;
  }[];
};

type Group = MemoryOverview["projects"][number];

const hasNotes = (c: ClaudeNotes | null) =>
  c !== null && (c.notes.length > 0 || c.index.length > 0);

/**
 * `repos` are the repo paths the server knows besides the agents' project
 * folders (task and agent workspaces). A project with no agent topics and no
 * Claude notes is left out.
 */
export function memoryOverview(opts: {
  root: string;
  agents: { id: string; dir: string }[];
  repos: string[];
}): MemoryOverview {
  const source = claudeNotes();
  const groups = new Map<string, Group>();
  const group = (path: string | null, key: string): Group => {
    const id = path ?? `\0${key}`;
    let g = groups.get(id);
    if (!g) {
      g = {
        path,
        key: path ? sanitizeKey(path) : key,
        agents: [],
        claude: null,
      };
      groups.set(id, g);
    }
    return g;
  };
  const roles: MemoryOverview["roles"] = [];
  for (const a of opts.agents) {
    const view = memoryView(memoryDir(opts.root, a.id), a.dir);
    if (view.role.length > 0) roles.push({ agent: a.id, topics: view.role });
    for (const p of view.projects) {
      group(p.path ? resolve(p.path) : null, p.key).agents.push({
        agent: a.id,
        key: p.key,
        topics: p.topics,
      });
    }
  }
  for (const repo of opts.repos) group(resolve(repo), "");
  for (const g of groups.values()) {
    if (g.path === null) continue;
    const notes = source.notesFor(g.path);
    g.claude = notes.exists ? notes : null;
  }
  const projects = [...groups.values()]
    .filter((g) => g.agents.length > 0 || hasNotes(g.claude))
    .sort(
      (a, b) =>
        Number(a.path === null) - Number(b.path === null) ||
        (a.path ?? a.key).localeCompare(b.path ?? b.key),
    );
  return { root: opts.root, claudeDir: source.projectsDir, roles, projects };
}
