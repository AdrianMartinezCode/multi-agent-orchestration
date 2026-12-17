// The `## Memory` block (ADR 0125): an index of the role topics and of this
// turn's project topics, with `load: always` topics' notes inlined.
import { resolve } from "node:path";
import type { ClaudeNotes } from "../ports/claude-notes.ts";
import { listTopics, noteText, readLegacy, type Topic } from "./files.ts";
import { projectKey, scopeDir } from "./names.ts";

export const NOTE_MAX = 300;
export const TOPIC_NOTES_MAX = 30;
export const INDEX_MAX = 40;
export const INLINE_MAX = 60;

export const GUIDANCE =
  "Role notes (true in any project) and notes for this project only. Before you start, recall(scope, topic) each listed topic whose description matches the task. Before you end a task, remember at most one or two notes, and only when something taught you one: a denied command and what worked instead, a repo command, path or convention found the hard way, a correction from your caller, a reviewer or the human, an approach that failed. Scope project when it holds only for this repo, role otherwise. One short sentence per note; check the topics before adding one; when a note is wrong, forget it and remember the corrected one.";

export const PROJECT_OFF = "Project notes are off: this turn has no workspace.";

const newestFirst = (a: Topic, b: Topic) =>
  (b.modified ?? "").localeCompare(a.modified ?? "");

const day = (t: Topic) => (t.modified ? t.modified.slice(0, 10) : "");

export const CLAUDE_MAX = 20;

/**
 * The human's Claude Code notes for this project, one line each, bodies left
 * out (ADR 0151); "" when there are none.
 */
export function renderClaudeNotes(claude: ClaudeNotes): string {
  if (claude.notes.length === 0) return "";
  const hooks = new Map(claude.index.map((e) => [e.file, e.hook]));
  const line = (n: ClaudeNotes["notes"][number]) => {
    const text = n.description || hooks.get(n.file) || "";
    return `- \`${n.file}\`${n.type ? ` (${n.type})` : ""}${text ? `: ${text}` : ""}`;
  };
  const more = claude.notes.length - CLAUDE_MAX;
  return [
    "### Claude notes (read-only, the human's Claude Code memory for this project)",
    'Read one with recall(scope: "claude", topic: <file>); you cannot change them.',
    ...claude.notes.slice(0, CLAUDE_MAX).map(line),
    ...(more > 0 ? [`…and ${more} more`] : []),
  ].join("\n");
}

/** The memory block body for a turn on `repo` (null: no project). */
export function renderMemory(
  agentMemDir: string,
  agentDir: string,
  repo: string | null,
): string {
  const legacy = readLegacy(agentDir);
  const role = [
    ...(legacy ? [legacy] : []),
    ...listTopics(scopeDir(agentMemDir, null, "role")).sort(newestFirst),
  ];
  const project = listTopics(scopeDir(agentMemDir, repo, "project")).sort(
    newestFirst,
  );
  if (role.length + project.length === 0) {
    return repo === null
      ? `${GUIDANCE}\n\nNo notes yet.\n\n${PROJECT_OFF}`
      : `${GUIDANCE}\n\nNo notes yet.`;
  }
  let lines = INDEX_MAX;
  let inline = INLINE_MAX;
  let hidden = 0;
  const group = (topics: Topic[]): string[] =>
    topics.flatMap((t) => {
      if (lines === 0) {
        hidden++;
        return [];
      }
      lines--;
      return topicLines(t);
    });
  const topicLines = (t: Topic): string[] => {
    const n = `${t.notes.length} note${t.notes.length === 1 ? "" : "s"}`;
    const head = t.readOnly
      ? `- \`${t.name}\` (${n}, read-only): ${t.description}; run \`pnpm cli memory import\``
      : `- \`${t.name}\` (${n}, ${day(t)}): ${t.description}`;
    if (!t.always) return [head];
    if (t.notes.length > inline) {
      return [`${head} (always, not inlined: over the limit)`];
    }
    inline -= t.notes.length;
    return [head, ...t.notes.map((note) => `  - ${noteText(note)}`)];
  };
  const out = [GUIDANCE, "", "### Role"];
  out.push(...(role.length ? group(role) : ["No role notes yet."]));
  if (repo === null) {
    out.push("", PROJECT_OFF);
  } else {
    const key = projectKey(agentMemDir, repo);
    out.push(`### Project \`${key}\` (${resolve(repo)})`);
    out.push(
      ...(project.length ? group(project) : ["No notes for this project yet."]),
    );
  }
  if (hidden > 0) {
    out.push(
      `…and ${hidden} more topics: consolidate them with recall and forget.`,
    );
  }
  return out.join("\n");
}
