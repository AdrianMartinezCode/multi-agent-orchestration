// One agent's memory in every scope, for the CLI and the API (ADR 0124).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { listTopics, noteText, readLegacy, type Topic } from "./files.ts";

export type MemoryTopicView = {
  name: string;
  description: string;
  always: boolean;
  modified: string | null;
  readOnly: boolean;
  /** Msg tags stripped. */
  notes: string[];
};

export type MemoryView = {
  /** The agent's memory folder, for the empty state. */
  dir: string;
  role: MemoryTopicView[];
  projects: { key: string; path: string | null; topics: MemoryTopicView[] }[];
};

const topicView = (t: Topic): MemoryTopicView => ({
  name: t.name,
  description: t.description,
  always: t.always,
  modified: t.modified,
  readOnly: t.readOnly === true,
  notes: t.notes.map(noteText),
});

function projectPath(dir: string): string | null {
  const file = join(dir, ".path");
  return existsSync(file) ? readFileSync(file, "utf8").trim() || null : null;
}

/** Role topics (legacy first, then by name) and every project's, by key. */
export function memoryView(agentMemDir: string, agentDir: string): MemoryView {
  const legacy = readLegacy(agentDir);
  const projectsDir = join(agentMemDir, "projects");
  const keys = existsSync(projectsDir)
    ? readdirSync(projectsDir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort()
    : [];
  return {
    dir: agentMemDir,
    role: [
      ...(legacy ? [legacy] : []),
      ...listTopics(join(agentMemDir, "role")),
    ].map(topicView),
    projects: keys.flatMap((key) => {
      const dir = join(projectsDir, key);
      const topics = listTopics(dir).map(topicView);
      return topics.length > 0 ? [{ key, path: projectPath(dir), topics }] : [];
    }),
  };
}
