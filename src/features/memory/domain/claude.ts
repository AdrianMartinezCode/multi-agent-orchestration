// Rules for reading the human's Claude Code notes (ADR 0151): where a repo's
// notes live, what the index lines and note files look like, which topic
// names a tool may ask for. Pure; the disk work is in `adapters/claude-fs.ts`.
import { resolve } from "node:path";

/** One line of the notes folder's `MEMORY.md`: `- [Title](file.md) — hook`. */
export type ClaudeIndexEntry = { title: string; file: string; hook: string };

/** One note file with its frontmatter read. */
export type ClaudeNote = {
  file: string;
  name: string;
  description: string;
  type: "user" | "feedback" | "project" | "reference" | null;
  body: string;
  /** ISO time of the file's last change, or null when unknown. */
  modified: string | null;
};

/** The notes Claude Code keeps for one repo. */
export type ClaudeNotes = {
  /** The repo path asked for. */
  project: string;
  /** The folder the notes were looked for in. */
  dir: string;
  exists: boolean;
  index: ClaudeIndexEntry[];
  notes: ClaudeNote[];
};

/** The folder name Claude Code gives a repo under `projects/`. */
export const encodeProjectPath = (path: string): string =>
  resolve(path).replace(/[^A-Za-z0-9]/g, "-");

const INDEX_LINE = /^\s*-\s+\[([^\]]+)\]\(([^)\s]+)\)\s*(?:[—–-]\s*(.*))?$/;

/** The entries of a `MEMORY.md`; lines of any other shape are skipped. */
export function parseIndex(text: string): ClaudeIndexEntry[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const m = INDEX_LINE.exec(line);
    if (!m?.[1] || !m[2]) return [];
    return [{ title: m[1].trim(), file: m[2], hook: (m[3] ?? "").trim() }];
  });
}

const TYPES = ["user", "feedback", "project", "reference"] as const;

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/**
 * A note from its file text. `parsed` is the frontmatter split of that text,
 * or null when it has none or is broken; the whole text is then the body.
 */
export function claudeNote(
  file: string,
  fileText: string,
  parsed: { data: unknown; body: string } | null,
  modified: string | null,
): ClaudeNote {
  const stem = file.replace(/\.md$/i, "");
  const data =
    parsed && typeof parsed.data === "object" && parsed.data !== null
      ? (parsed.data as Record<string, unknown>)
      : {};
  const meta = (data.metadata ?? {}) as Record<string, unknown>;
  const type = TYPES.find((t) => t === meta.type) ?? null;
  return {
    file,
    name: text(data.name) || stem,
    description: text(data.description),
    type,
    body: parsed ? parsed.body : fileText,
    modified,
  };
}

const TOPIC = /^[A-Za-z0-9._-]+$/;

/** The note file a recall topic names, or why it is refused (blocks traversal). */
export function checkClaudeTopic(
  topic: string,
): { file: string } | { error: string } {
  if (!TOPIC.test(topic)) {
    return {
      error: `bad topic '${topic}': use the note's file name, letters, digits, '.', '_' and '-' only`,
    };
  }
  const file = topic.toLowerCase().endsWith(".md") ? topic : `${topic}.md`;
  if (file.toLowerCase() === "memory.md") {
    return { error: "MEMORY.md is the index; name one of the notes" };
  }
  return { file };
}
