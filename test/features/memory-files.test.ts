import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fsMemoryFiles } from "../../src/features/memory/adapters/fs.ts";
import { memoryFiles } from "../../src/features/memory/app/files.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "memory-files-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const topic = (name: string, notes: string[]) => ({
  name,
  description: `about ${name}`,
  always: false,
  modified: null,
  notes,
});

describe("MemoryFiles (file adapter)", () => {
  it("writes a topic with a modified time, reads it back and lists it", () => {
    const files = fsMemoryFiles();
    files.writeTopic(join(dir, "role"), topic("b", ["one"]), new Date(5));
    files.writeTopic(join(dir, "role"), topic("a", ["two <!-- msg:m1 -->"]));
    expect(files.readTopic(join(dir, "role"), "b")).toEqual({
      ...topic("b", ["one"]),
      modified: "1970-01-01T00:00:00.005Z",
    });
    expect(files.listTopics(join(dir, "role")).map((t) => t.name)).toEqual([
      "a",
      "b",
    ]);
    expect(files.listTopics(null)).toEqual([]);
    expect(files.readTopic(join(dir, "role"), "none")).toBeNull();
  });

  it("deletes a topic file when no notes are left", () => {
    const files = fsMemoryFiles();
    files.writeTopic(dir, topic("a", ["x"]));
    files.writeTopic(dir, topic("a", []));
    expect(existsSync(join(dir, "a.md"))).toBe(false);
  });

  it("keys a project by its folder name and records its path", () => {
    const files = fsMemoryFiles();
    const repo = join(dir, "repos", "app");
    expect(files.projectKey(dir, repo)).toBe("app");
    expect(existsSync(join(dir, "projects"))).toBe(false);
    expect(files.projectKey(dir, repo, { create: true })).toBe("app");
    expect(readFileSync(join(dir, "projects", "app", ".path"), "utf8")).toBe(
      `${repo}\n`,
    );
    const other = join(dir, "other", "app");
    const key = files.projectKey(dir, other, { create: true });
    expect(key).toMatch(/^app-[0-9a-f]{6}$/);
    expect(files.projects(dir)).toEqual([
      { key: "app", dir: join(dir, "projects", "app"), path: repo },
      { key, dir: join(dir, "projects", key), path: other },
    ]);
  });

  it("reads the legacy MEMORY.md as a read-only topic and removes it with its folder", () => {
    const files = fsMemoryFiles();
    const folder = join(dir, "memory");
    mkdirSync(folder);
    const file = join(folder, "MEMORY.md");
    expect(files.readLegacy(dir)).toBeNull();
    expect(files.readLegacyText(file)).toBeNull();
    writeFileSync(file, "# Notes\n- use pnpm\n");
    expect(files.readLegacy(dir)).toMatchObject({
      name: "legacy",
      always: true,
      readOnly: true,
      notes: ["# Notes", "use pnpm"],
    });
    expect(files.readLegacyText(file)).toBe("# Notes\n- use pnpm\n");
    files.removeLegacy(file);
    expect(existsSync(folder)).toBe(false);
  });

  it("keeps the legacy folder when other files are in it", () => {
    const files = fsMemoryFiles();
    const folder = join(dir, "memory");
    mkdirSync(folder);
    writeFileSync(join(folder, "MEMORY.md"), "x\n");
    writeFileSync(join(folder, "keep.txt"), "y");
    files.removeLegacy(join(folder, "MEMORY.md"));
    expect(readdirSync(folder)).toEqual(["keep.txt"]);
  });
});

describe("memory feature wiring", () => {
  it("is bound by the test setup, as main/ binds it", () => {
    expect(() => memoryFiles()).not.toThrow();
  });

  it("uses no node:fs or node:crypto outside its adapter", () => {
    const root = join(import.meta.dirname, "..", "..", "src", "features");
    const offenders = (
      readdirSync(join(root, "memory"), { recursive: true }) as string[]
    )
      .map((f) => f.replaceAll("\\", "/"))
      .filter((f) => f.endsWith(".ts") && !f.startsWith("adapters/"))
      .filter((f) =>
        /from\s+"node:(fs|crypto)"/.test(
          readFileSync(join(root, "memory", f), "utf8"),
        ),
      );
    expect(offenders).toEqual([]);
  });
});
