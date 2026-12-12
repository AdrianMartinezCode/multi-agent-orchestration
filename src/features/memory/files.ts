// Topic files of agent memory (ADR 0125): frontmatter with `description`,
// `load: always` and `modified`, then one `- note <!-- msg:id -->` per line.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { stringify } from "yaml";
import { splitFrontmatter } from "../../adapters/definitions/frontmatter.ts";
import { LEGACY_TOPIC } from "./names.ts";

export type Topic = {
  name: string;
  description: string;
  always: boolean;
  /** ISO time of the last write, or null when unknown. */
  modified: string | null;
  /** Note lines without the leading `- `, msg tags kept. */
  notes: string[];
  readOnly?: boolean;
};

const TAG = /\s*<!-- msg:[^>]*-->\s*$/;

/** A note without its msg tag. */
export const noteText = (note: string) => note.replace(TAG, "").trim();

const noteLines = (body: string) =>
  body
    .split(/\r?\n/)
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2).trim());

/**
 * Every non-empty line of the old MEMORY.md, headings and prose included,
 * with a leading `- ` or `* ` bullet dropped, so an import loses nothing.
 */
export const legacyLines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "")
    .map((l) => l.replace(/^[-*]\s+/, ""));

/** One topic file, or null when it does not exist. */
export function readTopic(dir: string, name: string): Topic | null {
  const file = join(dir, `${name}.md`);
  if (!existsSync(file)) return null;
  const { data, body } = splitFrontmatter(readFileSync(file, "utf8"), file);
  const d = (data ?? {}) as Record<string, unknown>;
  return {
    name,
    description: typeof d.description === "string" ? d.description : "",
    always: d.load === "always",
    modified: typeof d.modified === "string" ? d.modified : null,
    notes: noteLines(body),
  };
}

/** Every topic in a scope folder, sorted by name; a broken file is left out. */
export function listTopics(dir: string | null): Topic[] {
  if (dir === null || !existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .flatMap((f) => {
      try {
        const t = readTopic(dir, f.slice(0, -3));
        return t ? [t] : [];
      } catch {
        return [];
      }
    });
}

/** Writes a topic and sets `modified`; with no notes left the file is deleted. */
export function writeTopic(dir: string, topic: Topic, now = new Date()): void {
  const file = join(dir, `${topic.name}.md`);
  if (topic.notes.length === 0) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(dir, { recursive: true });
  const front = stringify({
    description: topic.description,
    ...(topic.always && { load: "always" }),
    modified: now.toISOString(),
  });
  const notes = topic.notes.map((n) => `- ${n}\n`).join("");
  writeFileSync(file, `---\n${front}---\n${notes}`);
}

/** Adds a note unless one with the same text is there; false when it was. */
export function addNote(topic: Topic, note: string, tag?: string): boolean {
  const text = noteText(note);
  if (topic.notes.some((n) => noteText(n) === text)) return false;
  topic.notes.push(tag ? `${text} <!-- msg:${tag} -->` : text);
  return true;
}

/** The notes whose text contains `part`; removes the one when only one does. */
export function removeNote(topic: Topic, part: string): string[] {
  const hits = topic.notes.filter((n) => noteText(n).includes(part));
  if (hits.length === 1) topic.notes = topic.notes.filter((n) => n !== hits[0]);
  return hits.map(noteText);
}

/** `agents/<id>/memory/MEMORY.md` as the read-only, always-loaded `legacy` topic. */
export function readLegacy(agentDir: string): Topic | null {
  const file = join(agentDir, "memory", "MEMORY.md");
  if (!existsSync(file)) return null;
  const notes = legacyLines(readFileSync(file, "utf8"));
  if (notes.length === 0) return null;
  return {
    name: LEGACY_TOPIC,
    description: "notes from the old MEMORY.md",
    always: true,
    modified: statSync(file).mtime.toISOString(),
    notes,
    readOnly: true,
  };
}
