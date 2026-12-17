// Pure helpers of the Memory view (ADR 0152): the address, titles, counts, sorting.
import type {
  ClaudeMemory,
  ClaudeNoteType,
  MemoryOverview,
  MemoryProject,
} from "./memory-types.ts";
import type { Route } from "./route.ts";

export type MemoryMode = "project" | "agent";
/** What `/memory?…` says: the mode, what is picked and the filter text. */
export type MemoryAddress = {
  mode: MemoryMode;
  project: string | null;
  agent: string | null;
  q: string;
};

/** `agent` implies By agent; `project` and nothing else is By project. */
export function readAddress(
  query: Record<string, string> | undefined,
): MemoryAddress {
  const agent = query?.agent || null;
  return {
    mode: agent !== null || query?.by === "agent" ? "agent" : "project",
    project: agent === null ? query?.project || null : null,
    agent,
    q: query?.q ?? "",
  };
}

/** The address of a state: what is picked decides the mode, `q` comes last. */
export function addressRoute(a: Partial<MemoryAddress>): Route {
  const query: Record<string, string> = {};
  if (a.agent) query.agent = a.agent;
  else if (a.mode === "agent") query.by = "agent";
  else if (a.project) query.project = a.project;
  if (a.q) query.q = a.q;
  return {
    view: "memory",
    id: null,
    ...(Object.keys(query).length > 0 && { query }),
  };
}

/** A fork's key ends in a hash: `my-app-3a2623`. */
export const isFork = (key: string) => /-[0-9a-f]{6,}$/.test(key);

/** The path's last folder; the key is for the address only. */
export function projectTitle(p: { key: string; path: string | null }): string {
  const last = p.path?.split("/").filter(Boolean).pop();
  return last ?? p.key.replace(/-[0-9a-f]{6,}$/, "");
}

export type ClaudeRow = {
  file: string;
  title: string;
  hook: string;
  type: ClaudeNoteType;
  body: string;
  modified: string | null;
};

const byModified = <T extends { modified: string | null }>(a: T, b: T) =>
  (b.modified ?? "").localeCompare(a.modified ?? "");

/** The Claude notes with the title and hook of their index line, newest first. */
export function claudeRows(c: ClaudeMemory | null): ClaudeRow[] {
  if (!c) return [];
  return c.notes
    .map((n) => {
      const line = c.index.find((i) => i.file === n.file);
      return {
        file: n.file,
        title: line?.title ?? n.name,
        hook: line?.hook ?? n.description,
        type: n.type,
        body: n.body,
        modified: n.modified,
      };
    })
    .sort(byModified);
}

export function latestDate(
  dates: (string | null | undefined)[],
): string | null {
  let best: string | null = null;
  for (const d of dates) if (d && (best === null || d > best)) best = d;
  return best;
}

const topicsNotes = (topics: { notes: string[] }[]) =>
  topics.reduce((n, t) => n + t.notes.length, 0);

export { topicsNotes };

export type ProjectStats = {
  agents: number;
  agentNotes: number;
  claudeNotes: number;
  notes: number;
  latest: string | null;
};

export function projectStats(p: MemoryProject): ProjectStats {
  const topics = p.agents.flatMap((a) => a.topics);
  const agentNotes = topicsNotes(topics);
  const claudeNotes = p.claude?.notes.length ?? 0;
  return {
    agents: p.agents.length,
    agentNotes,
    claudeNotes,
    notes: agentNotes + claudeNotes,
    latest: latestDate([
      ...topics.map((t) => t.modified),
      ...(p.claude?.notes.map((n) => n.modified) ?? []),
    ]),
  };
}

/** Every role note, every agent note of every project and every Claude note. */
export function noteCount(data: MemoryOverview): number {
  return (
    data.roles.reduce((n, r) => n + topicsNotes(r.topics), 0) +
    data.projects.reduce((n, p) => n + projectStats(p).notes, 0)
  );
}

export type MemorySort = "recent" | "name" | "notes";

/** A new array; a tie keeps the order it came in. */
export function sortProjects(
  projects: MemoryProject[],
  sort: MemorySort,
): MemoryProject[] {
  const stats = new Map(projects.map((p) => [p, projectStats(p)]));
  const of = (p: MemoryProject) => stats.get(p) as ProjectStats;
  return [...projects].sort((a, b) =>
    sort === "name"
      ? projectTitle(a).localeCompare(projectTitle(b))
      : sort === "notes"
        ? of(b).notes - of(a).notes
        : (of(b).latest ?? "").localeCompare(of(a).latest ?? ""),
  );
}

export const plural = (n: number, word: string) =>
  `${n} ${word}${n === 1 ? "" : "s"}`;

/** "Dec 14, 2026" and "Dec 14". */
export const fullDay = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
export const shortDay = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
