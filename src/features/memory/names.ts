// Topic names, project keys and folders of agent memory (ADR 0125). Every
// name is checked before it is joined into a path, so nothing escapes.
import { basename, join, resolve } from "node:path";
import { memoryFiles } from "./files.ts";

/** The legacy MEMORY.md shows as this read-only topic. */
export const LEGACY_TOPIC = "legacy";
const TOPIC = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const TOPIC_MAX = 48;

/** One agent's memory folder under the root. */
export const memoryDir = (memoryRoot: string, agentId: string) =>
  join(resolve(memoryRoot), agentId);

/** Why `topic` is not a writable topic name, or null when it is. */
export function checkTopic(topic: string): string | null {
  if (topic === LEGACY_TOPIC) {
    return "topic 'legacy' is read-only (the old MEMORY.md)";
  }
  if (topic.length > TOPIC_MAX || !TOPIC.test(topic)) {
    return `bad topic name '${topic}': lowercase letters and digits joined by '-', at most ${TOPIC_MAX} characters`;
  }
  return null;
}

/** A repo's folder name, safe as one path segment. */
export function sanitizeKey(repo: string): string {
  const key = basename(resolve(repo))
    .replace(/[^A-Za-z0-9._-]/g, "-")
    .replace(/^\.+/, "");
  return key === "" ? "repo" : key;
}

/**
 * The key of `repo` under `<agentMemDir>/projects`: the sanitised basename,
 * or `<base>-<6 hex>` when another repo already holds that folder. A read
 * creates nothing; with `create` the folder and its `.path` are written (the
 * `MemoryFiles` port does the disk work).
 */
export function projectKey(
  agentMemDir: string,
  repo: string,
  opts: { create?: boolean } = {},
): string {
  return memoryFiles().projectKey(agentMemDir, repo, opts);
}

/** The folder of one scope's topics, or null for a project scope with no project. */
export function scopeDir(
  agentMemDir: string,
  repo: string | null,
  scope: "role" | "project",
  create = false,
): string | null {
  if (scope === "role") return join(agentMemDir, "role");
  if (repo === null) return null;
  return join(
    agentMemDir,
    "projects",
    projectKey(agentMemDir, repo, { create }),
  );
}
