// The memory feature's file access (ADR 0125, 0142): what the topic files, the
// project folders and the legacy MEMORY.md need from the disk. The feature code
// holds no `node:fs`; `adapters/fs.ts` implements this and `main/` wires it.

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

/** One project folder of an agent's memory. */
export type ProjectFolder = {
  key: string;
  dir: string;
  /** The repo path in the folder's `.path`, or null. */
  path: string | null;
};

export interface MemoryFiles {
  /** One topic file, or null when it does not exist. */
  readTopic(dir: string, name: string): Topic | null;
  /** Every topic in a scope folder, sorted by name; a broken file is left out. */
  listTopics(dir: string | null): Topic[];
  /** Writes a topic and sets `modified`; with no notes left the file is deleted. */
  writeTopic(dir: string, topic: Topic, now?: Date): void;
  /** `agents/<id>/memory/MEMORY.md` as the read-only, always-loaded `legacy` topic. */
  readLegacy(agentDir: string): Topic | null;
  /** The text of a legacy MEMORY.md, or null when the file does not exist. */
  readLegacyText(file: string): string | null;
  /** Deletes the legacy file and its folder when that is empty. */
  removeLegacy(file: string): void;
  /**
   * The key of `repo` under `<agentMemDir>/projects`: the sanitised basename,
   * or `<base>-<6 hex>` when another repo already holds that folder. A read
   * creates nothing; with `create` the folder and its `.path` are written.
   */
  projectKey(
    agentMemDir: string,
    repo: string,
    opts?: { create?: boolean },
  ): string;
  /** The project folders under `<agentMemDir>/projects`, sorted by key. */
  projects(agentMemDir: string): ProjectFolder[];
  /** The sha256 of `text` as hex (the feature code holds no `node:crypto`). */
  digest(text: string): string;
}
