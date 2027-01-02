// A forced write whose rename into place fails. `node:fs` is mocked for this
// file alone: `renameSync` passes through unless a test refuses it.
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FsSkillFolderGateway } from "../../../src/features/skills/adapters/out/fs/fs-skill-folder.gateway.ts";
import { tempDir } from "../fakes/definition-folders.ts";

const rename = vi.hoisted(() => {
  // A setup file may have loaded the gateway already, with the real `node:fs`.
  vi.resetModules();
  return { refuses: (_from: string, _to: string): boolean => false };
});

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const renameSync: typeof fs.renameSync = (from, to) => {
    if (rename.refuses(String(from), String(to))) {
      throw new Error("EIO: rename refused");
    }
    fs.renameSync(from, to);
  };
  return { ...fs, renameSync };
});

let root: string;
let parent: string;
let dir: string;

const gateway = new FsSkillFolderGateway();
const files = [
  { path: "SKILL.md", text: "# Skill\n" },
  { path: "refs/deep/a.md", text: "A\n" },
];
const others = [{ path: "SKILL.md", text: "# Other\n" }];

beforeEach(() => {
  root = tempDir("skill-folder-restore");
  parent = join(root, "parent");
  dir = join(parent, "skill");
  mkdirSync(parent);
  rename.refuses = () => false;
  gateway.write(dir, files, false);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const thrownByWrite = (): Error | undefined => {
  try {
    gateway.write(dir, others, true);
  } catch (error) {
    return error as Error;
  }
  return undefined;
};

describe("FsSkillFolderGateway write that cannot rename into place", () => {
  it("restores the old files and leaves no folder beside them", () => {
    rename.refuses = (from) => basename(from) === "next";

    expect(thrownByWrite()).toBeDefined();

    expect(gateway.read(dir)).toEqual({ files, problems: [] });
    expect(readdirSync(parent)).toEqual(["skill"]);
  });

  it("keeps the old files and names their folder when the restore fails too", () => {
    rename.refuses = (_from, to) => to === dir;

    const error = thrownByWrite();

    expect(error).toBeDefined();
    const left = readdirSync(parent);
    expect(left).toEqual([expect.stringMatching(/^\.skill-/)]);
    const kept = join(parent, left[0] as string);
    expect(error?.message).toContain(kept);
    for (const { path, text } of files) {
      expect(readFileSync(join(kept, "old", path), "utf8")).toBe(text);
    }
  });
});
