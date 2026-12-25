// Topic files of agent memory (ADR 0125): frontmatter with `description`,
// `load: always` and `modified`, then one `- note <!-- msg:id -->` per line.
// The disk access is behind the `MemoryFiles` port (`ports/files.ts`); the
// functions here are the note rules and the calls the feature code makes.
import type { MemoryFiles, Topic } from "../ports/files.ts";

export type { Topic };

const TAG = /\s*<!-- msg:[^>]*-->\s*$/;

/** A note without its msg tag. */
export const noteText = (note: string) => note.replace(TAG, "").trim();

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

let current: MemoryFiles | undefined;

/** Binds the disk access; `main/` calls it once with the file adapter. */
export function bindMemoryFiles(files: MemoryFiles): void {
  current = files;
}

/** The bound disk access; throws when `main/` has not wired it. */
export function memoryFiles(): MemoryFiles {
  if (!current) {
    throw new Error("memory files are not wired: call wireFeatures() first");
  }
  return current;
}

/** One topic file, or null when it does not exist. */
export const readTopic = (dir: string, name: string): Topic | null =>
  memoryFiles().readTopic(dir, name);

/** Every topic in a scope folder, sorted by name; a broken file is left out. */
export const listTopics = (dir: string | null): Topic[] =>
  memoryFiles().listTopics(dir);

/** Writes a topic and sets `modified`; with no notes left the file is deleted. */
export const writeTopic = (dir: string, topic: Topic, now?: Date): void =>
  memoryFiles().writeTopic(dir, topic, now);

/** `agents/<id>/memory/MEMORY.md` as the read-only, always-loaded `legacy` topic. */
export const readLegacy = (agentDir: string): Topic | null =>
  memoryFiles().readLegacy(agentDir);

/** Adds a note unless one with the same text is there; false when it was. */
export function addNote(topic: Topic, note: string, tag?: string): boolean {
  const text = noteText(note);
  if (topic.notes.some((n) => noteText(n) === text)) return false;
  topic.notes.push(tag ? `${text} <!-- msg:${tag} -->` : text);
  return true;
}

/** The notes whose text contains `part`, as they are stored. */
export const matchingNotes = (topic: Topic, part: string) =>
  topic.notes.filter((n) => noteText(n).includes(part));

/** The notes whose text contains `part`; removes the one when only one does. */
export function removeNote(topic: Topic, part: string): string[] {
  const hits = matchingNotes(topic, part);
  if (hits.length === 1) topic.notes = topic.notes.filter((n) => n !== hits[0]);
  return hits.map(noteText);
}
