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

/**
 * Where Claude Code keeps a repo's notes. `dir` is a folder name under
 * `~/.claude/projects/` or already the whole path; either reads the same.
 */
export function claudePath(dir: string): string {
  return dir.includes(".claude/projects/")
    ? dir
    : `~/.claude/projects/${dir}/memory`;
}

type Named = { key: string; path: string | null };

const parts = (p: Named) => p.path?.split("/").filter(Boolean) ?? [];
const folder = (p: Named) =>
  parts(p).pop() ?? p.key.replace(/-[0-9a-f]{6,}$/, "");

/**
 * The path's last folder, with as many parent folders as tell it apart from
 * the other repos in `among` that share that name.
 */
export function projectTitle(p: Named, among: Named[] = []): string {
  const name = folder(p);
  const others = among.filter((o) => o.path !== p.path && folder(o) === name);
  const own = parts(p);
  if (others.length === 0 || own.length === 0) return name;
  const tail = (o: Named, n: number) => parts(o).slice(-n).join("/");
  let n = 2;
  while (n < own.length && others.some((o) => tail(o, n) === tail(p, n))) n++;
  return tail(p, n);
}

/**
 * What the address calls a repo: its key, or its path when another repo has
 * the same key (two folders of one name).
 */
export function projectId(p: Named, among: Named[]): string {
  const shared = among.some((o) => o.key === p.key && o.path !== p.path);
  return shared ? (p.path ?? p.key) : p.key;
}

/**
 * The repo an address names; an old address by a shared key opens the first,
 * and one by path still opens its repo once the key is no longer shared.
 */
export function findProject<T extends Named>(
  projects: T[],
  picked: string | null,
): T | undefined {
  return (
    projects.find((p) => projectId(p, projects) === picked) ??
    projects.find((p) => p.key === picked) ??
    projects.find((p) => picked !== null && p.path === picked)
  );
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

/** The agent's topics in every scope: its role notes, then each project it has notes for. */
export function agentProjects(data: MemoryOverview, id: string) {
  return data.projects.flatMap((project) => {
    const topics = project.agents.find((a) => a.agent === id)?.topics ?? [];
    return topics.length > 0 ? [{ project, topics }] : [];
  });
}
export const roleTopics = (data: MemoryOverview, id: string) =>
  data.roles.find((r) => r.agent === id)?.topics ?? [];

export type AgentStats = {
  roleTopics: number;
  projects: number;
  topics: number;
  notes: number;
  latest: string | null;
};

export function agentStats(data: MemoryOverview, id: string): AgentStats {
  const role = roleTopics(data, id);
  const projects = agentProjects(data, id);
  const all = [...role, ...projects.flatMap((p) => p.topics)];
  return {
    roleTopics: role.length,
    projects: projects.length,
    topics: all.length,
    notes: topicsNotes(all),
    latest: latestDate(all.map((t) => t.modified)),
  };
}

/** Every agent the page knows plus any that only the notes name, in the order met. */
export function agentIds(data: MemoryOverview | null, cards: { id: string }[]) {
  const ids = new Set(cards.map((c) => c.id));
  for (const r of data?.roles ?? []) ids.add(r.agent);
  for (const p of data?.projects ?? [])
    for (const a of p.agents) ids.add(a.agent);
  return [...ids];
}

/** A new array; by name, by notes or by latest date. */
export function sortAgents(
  ids: string[],
  data: MemoryOverview,
  sort: MemorySort,
): string[] {
  const stats = new Map(ids.map((id) => [id, agentStats(data, id)]));
  const of = (id: string) => stats.get(id) as AgentStats;
  return [...ids].sort((a, b) =>
    sort === "name"
      ? a.localeCompare(b)
      : sort === "notes"
        ? of(b).notes - of(a).notes
        : (of(b).latest ?? "").localeCompare(of(a).latest ?? ""),
  );
}

/** The filter text, lower-cased; "" when there is none. */
export const needle = (q: string) => q.trim().toLowerCase();
const has = (needleText: string, ...texts: string[]) =>
  texts.some((t) => t.toLowerCase().includes(needleText));

/** Topics whose name, description or notes hold the text; all of them without a filter. */
export function filterTopics<
  T extends { name: string; description: string; notes: string[] },
>(topics: T[], q: string): T[] {
  const n = needle(q);
  return n === ""
    ? topics
    : topics.filter((t) => has(n, t.name, t.description, ...t.notes));
}

/** Claude rows whose title, hook or body hold the text. */
export function filterClaude(rows: ClaudeRow[], q: string): ClaudeRow[] {
  const n = needle(q);
  return n === "" ? rows : rows.filter((r) => has(n, r.title, r.hook, r.body));
}

/** The text cut at every match, for `<mark>`. */
export function splitMatches(
  text: string,
  q: string,
): { text: string; hit: boolean }[] {
  const n = needle(q);
  if (n === "") return [{ text, hit: false }];
  const parts: { text: string; hit: boolean }[] = [];
  const lower = text.toLowerCase();
  let at = 0;
  for (let i = lower.indexOf(n); i >= 0; i = lower.indexOf(n, at)) {
    if (i > at) parts.push({ text: text.slice(at, i), hit: false });
    parts.push({ text: text.slice(i, i + n.length), hit: true });
    at = i + n.length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), hit: false });
  return parts;
}

/** Topics and Claude notes of a repo that match. */
export function projectMatches(p: MemoryProject, q: string): number {
  return (
    p.agents.reduce((n, a) => n + filterTopics(a.topics, q).length, 0) +
    filterClaude(claudeRows(p.claude), q).length
  );
}

/** Topics of an agent, in every scope, that match. */
export function agentMatches(
  data: MemoryOverview,
  id: string,
  q: string,
): number {
  return (
    filterTopics(roleTopics(data, id), q).length +
    agentProjects(data, id).reduce(
      (n, p) => n + filterTopics(p.topics, q).length,
      0,
    )
  );
}

export const matchWord = (n: number) => `${n} ${n === 1 ? "match" : "matches"}`;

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
