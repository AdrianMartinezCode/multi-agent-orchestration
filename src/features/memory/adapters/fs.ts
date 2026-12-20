// `MemoryFiles` on the local disk (ADR 0125): topic files with frontmatter,
// project folders with a `.path` file, and the legacy MEMORY.md.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { stringify } from "yaml";
import { splitFrontmatter } from "../../../adapters/definitions/frontmatter.ts";
import { legacyLines } from "../app/files.ts";
import { LEGACY_TOPIC, sanitizeKey } from "../app/names.ts";
import type { MemoryFiles, ProjectFolder, Topic } from "../ports/files.ts";

const noteLines = (body: string) =>
  body
    .split(/\r?\n/)
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2).trim());

const pathFile = (dir: string) => join(dir, ".path");

function readTopic(dir: string, name: string): Topic | null {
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

function listTopics(dir: string | null): Topic[] {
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

function writeTopic(dir: string, topic: Topic, now = new Date()): void {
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

function readLegacy(agentDir: string): Topic | null {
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

function projectKey(
  agentMemDir: string,
  repo: string,
  opts: { create?: boolean } = {},
): string {
  const path = resolve(repo);
  const base = sanitizeKey(path);
  const own = join(agentMemDir, "projects", base);
  const holder = existsSync(pathFile(own))
    ? readFileSync(pathFile(own), "utf8").trim()
    : null;
  const free = !existsSync(own) || holder === null || holder === path;
  const key = free
    ? base
    : `${base}-${createHash("sha256").update(path).digest("hex").slice(0, 6)}`;
  if (opts.create) {
    const dir = join(agentMemDir, "projects", key);
    mkdirSync(dir, { recursive: true });
    if (!existsSync(pathFile(dir))) writeFileSync(pathFile(dir), `${path}\n`);
  }
  return key;
}

function projects(agentMemDir: string): ProjectFolder[] {
  const projectsDir = join(agentMemDir, "projects");
  if (!existsSync(projectsDir)) return [];
  return readdirSync(projectsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()
    .map((key) => {
      const dir = join(projectsDir, key);
      const file = pathFile(dir);
      return {
        key,
        dir,
        path: existsSync(file)
          ? readFileSync(file, "utf8").trim() || null
          : null,
      };
    });
}

/** The one implementation, built in `main/`. */
export function fsMemoryFiles(): MemoryFiles {
  return {
    readTopic,
    listTopics,
    writeTopic,
    readLegacy,
    readLegacyText: (file) =>
      existsSync(file) ? readFileSync(file, "utf8") : null,
    removeLegacy(file) {
      rmSync(file, { force: true });
      const folder = dirname(file);
      if (existsSync(folder) && readdirSync(folder).length === 0) {
        rmdirSync(folder);
      }
    },
    projectKey,
    projects,
    digest: (text) => createHash("sha256").update(text).digest("hex"),
  };
}
