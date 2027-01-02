import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsSkillFolderGateway } from "../../../src/features/skills/adapters/out/fs/fs-skill-folder.gateway.ts";
import { SkillRefusedError } from "../../../src/features/skills/domain/errors/skill-refused.error.ts";
import { tempDir, write } from "../fakes/definition-folders.ts";

let root: string;
let parent: string;
let dir: string;

beforeEach(() => {
  root = tempDir("skill-folder");
  parent = join(root, "parent");
  dir = join(parent, "skill");
  mkdirSync(parent);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const gateway = new FsSkillFolderGateway();
const files = [
  { path: "SKILL.md", text: "# Skill\n" },
  { path: "refs/deep/a.md", text: "A\n" },
];
const onDisk = (path: string) => readFileSync(join(dir, path), "utf8");
const below = (folder: string) =>
  (readdirSync(folder, { recursive: true }) as string[]).sort();
const ats = (problems: readonly { readonly at: string }[]) =>
  problems.map((p) => p.at).sort();

describe("FsSkillFolderGateway read", () => {
  it("reads every file below the folder, sorted by code unit order", () => {
    for (const path of ["é.md", "z.md", "a/z.md", "a.md", "a-b.md", "B.md"]) {
      write(join(dir, path), `text of ${path}`);
    }

    expect(gateway.read(dir)).toEqual({
      files: ["B.md", "a-b.md", "a.md", "a/z.md", "z.md", "é.md"].map(
        (path) => ({ path, text: `text of ${path}` }),
      ),
      problems: [],
    });
  });

  it("reports a link to a file or a folder and does not follow it", () => {
    write(join(root, "outside/secret.md"), "secret");
    write(join(dir, "SKILL.md"), "ok");
    mkdirSync(join(dir, "sub"));
    symlinkSync(join(root, "outside/secret.md"), join(dir, "sub/file.md"));
    symlinkSync(join(root, "outside"), join(dir, "folder"));

    const found = gateway.read(dir);

    expect(ats(found.problems)).toEqual(["folder", "sub/file.md"]);
    expect(found.files).toEqual([{ path: "SKILL.md", text: "ok" }]);
  });

  it("reports a folder that is itself a link at '.'", () => {
    write(join(root, "real/SKILL.md"), "ok");
    symlinkSync(join(root, "real"), dir);

    const found = gateway.read(dir);

    expect(ats(found.problems)).toEqual(["."]);
    expect(found.files).toEqual([]);
  });

  it("reports a missing folder at '.' without throwing", () => {
    const found = gateway.read(dir);

    expect(ats(found.problems)).toEqual(["."]);
    expect(found.files).toEqual([]);
  });

  it("reports invalid UTF-8 and returns no replaced text", () => {
    write(join(dir, "SKILL.md"), "ok");
    writeFileSync(join(dir, "bad.md"), Buffer.from([0x41, 0xff, 0xfe]));

    const found = gateway.read(dir);

    expect(ats(found.problems)).toEqual(["bad.md"]);
    expect(found.files).toEqual([{ path: "SKILL.md", text: "ok" }]);
  });

  it("keeps a UTF-8 BOM in the text", () => {
    write(join(dir, "SKILL.md"), "\uFEFFhello");

    expect(gateway.read(dir).files).toEqual([
      { path: "SKILL.md", text: "\uFEFFhello" },
    ]);
  });

  it("stops early on a folder with far too many files", () => {
    for (let i = 0; i < 500; i++) write(join(dir, `f${i}.md`), "x");

    const found = gateway.read(dir);

    expect(ats(found.problems)).toContain(".");
    expect(found.files.length).toBeLessThan(500);
  });

  it("stops early on a folder with far too many bytes", () => {
    write(join(dir, "big.md"), "x".repeat(5 * 1024 * 1024));

    const found = gateway.read(dir);

    expect(ats(found.problems)).toContain(".");
    expect(found.files).toEqual([]);
  });
});

describe("FsSkillFolderGateway write", () => {
  it("creates the folder, missing parents too, with nested files", () => {
    dir = join(root, "missing/more/skill");

    gateway.write(dir, files, false);

    expect(below(dir)).toEqual([
      "SKILL.md",
      "refs",
      "refs/deep",
      "refs/deep/a.md",
    ]);
    expect(onDisk("SKILL.md")).toBe("# Skill\n");
    expect(onDisk("refs/deep/a.md")).toBe("A\n");
  });

  it("does nothing when the same files are already there", () => {
    gateway.write(dir, files, false);
    const old = new Date("2020-01-01T00:00:00Z");
    utimesSync(join(dir, "SKILL.md"), old, old);
    utimesSync(dir, old, old);
    const stamp = () =>
      [dir, join(dir, "SKILL.md")].map((path) => {
        const { ino, mtimeMs } = statSync(path);
        return { ino, mtimeMs };
      });
    const before = stamp();

    gateway.write(dir, files, false);
    gateway.write(dir, files, true);

    expect(stamp()).toEqual(before);
  });

  it("refuses different files and leaves the folder untouched", () => {
    write(join(dir, "SKILL.md"), "mine");
    write(join(dir, "extra.md"), "extra");

    expect(() => gateway.write(dir, files, false)).toThrow(SkillRefusedError);
    expect(below(dir)).toEqual(["SKILL.md", "extra.md"]);
    expect(onDisk("SKILL.md")).toBe("mine");
    expect(readdirSync(parent)).toEqual(["skill"]);
  });

  it("with force holds exactly the new files and leaves no sibling", () => {
    write(join(dir, "SKILL.md"), "mine");
    write(join(dir, "old/extra.md"), "extra");

    gateway.write(dir, files, true);

    expect(below(dir)).toEqual([
      "SKILL.md",
      "refs",
      "refs/deep",
      "refs/deep/a.md",
    ]);
    expect(onDisk("SKILL.md")).toBe("# Skill\n");
    expect(readdirSync(parent)).toEqual(["skill"]);
  });

  it("writes an existing empty folder without force", () => {
    mkdirSync(dir);

    gateway.write(dir, files, false);

    expect(onDisk("SKILL.md")).toBe("# Skill\n");
    expect(onDisk("refs/deep/a.md")).toBe("A\n");
  });

  it.each(["../x", "/abs", "a/../../x", "", "a//b"])(
    "refuses the path %j and writes nothing",
    (path) => {
      const bad = [...files, { path, text: "bad" }];

      expect(() => gateway.write(dir, bad, false)).toThrow(SkillRefusedError);
      expect(existsSync(dir)).toBe(false);
      expect(readdirSync(parent)).toEqual([]);
    },
  );

  it("refuses a folder that is a link, even with force", () => {
    const target = join(root, "target");
    write(join(target, "keep.md"), "keep");
    symlinkSync(target, dir);

    expect(() => gateway.write(dir, files, true)).toThrow(SkillRefusedError);
    expect(lstatSync(dir).isSymbolicLink()).toBe(true);
    expect(below(target)).toEqual(["keep.md"]);
    expect(readFileSync(join(target, "keep.md"), "utf8")).toBe("keep");
  });
});
