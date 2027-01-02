import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  lutimesSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FsSkillCacheGateway } from "../../../src/features/skills/adapters/out/fs/fs-skill-cache.gateway.ts";
import { YamlSkillContentGateway } from "../../../src/features/skills/adapters/out/json/yaml-skill-content.gateway.ts";
import { SkillRefusedError } from "../../../src/features/skills/domain/errors/skill-refused.error.ts";
import type { ResolvedSkill } from "../../../src/features/skills/domain/model/skill-catalogue.ts";
import {
  type SkillSet,
  type SkillSetItem,
  skillSetValue,
} from "../../../src/features/skills/domain/model/skill-set.ts";
import type { SkillFile } from "../../../src/features/skills/domain/model/skill-version.ts";
import { tempDir, write } from "../fakes/definition-folders.ts";

const content = new YamlSkillContentGateway();

let parent: string;
let root: string;
let loaded: Map<string, readonly SkillFile[]>;
let warn: ReturnType<typeof vi.fn<(message: string) => void>>;
let load: ReturnType<
  typeof vi.fn<(skill: ResolvedSkill) => readonly SkillFile[]>
>;
let gateway: FsSkillCacheGateway;

beforeEach(() => {
  parent = tempDir("skill-cache");
  root = join(parent, "cache");
  loaded = new Map();
  warn = vi.fn<(message: string) => void>();
  load = vi.fn((skill: ResolvedSkill) => loaded.get(skill.skillId) ?? []);
  gateway = new FsSkillCacheGateway(root, content, warn);
});
afterEach(() => rmSync(parent, { recursive: true, force: true }));

const filesOf = (name: string): SkillFile[] => [
  { path: "SKILL.md", text: `# ${name}\n` },
  { path: "refs/deep/a.md", text: `A of ${name}\n` },
];

function item(
  folder: string,
  name: string,
  files: readonly SkillFile[] = filesOf(name),
): SkillSetItem {
  const skillId = randomUUID();
  loaded.set(skillId, files);
  const { contentHash } = content.read(files);
  return {
    folder,
    skill: { skillId, name, version: 1, description: "", contentHash },
  };
}

const setOf = (...items: SkillSetItem[]): SkillSet => ({
  setHash: createHash("sha256").update(skillSetValue(items)).digest("hex"),
  items,
});
const sample = () => setOf(item("shared", "beta"), item("builder", "alpha"));

const entries = (dir: string) =>
  existsSync(dir)
    ? (readdirSync(dir, { recursive: true }) as string[]).sort()
    : [];
const skillPaths = (folder: string, name: string) =>
  [
    "",
    "/skills",
    `/skills/${name}`,
    `/skills/${name}/SKILL.md`,
    `/skills/${name}/refs`,
    `/skills/${name}/refs/deep`,
    `/skills/${name}/refs/deep/a.md`,
  ].map((path) => `${folder}${path}`);
const SAMPLE_PATHS = [
  ...skillPaths("builder", "alpha"),
  ...skillPaths("shared", "beta"),
].sort();

/** The sample set is on disk, with exactly its files. */
function expectWhole(set: SkillSet): void {
  const dir = join(root, set.setHash);
  expect(lstatSync(dir).isDirectory()).toBe(true);
  expect(entries(dir)).toEqual(SAMPLE_PATHS);
  for (const { folder, skill } of set.items) {
    for (const { path, text } of filesOf(skill.name)) {
      const file = join(dir, folder, "skills", skill.name, path);
      expect(lstatSync(file).isFile()).toBe(true);
      expect(readFileSync(file, "utf8")).toBe(text);
      expect(statSync(file).mode & 0o777).toBe(0o444);
    }
  }
}

const HOUR = 60 * 60 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms);
const age = (path: string, ms = 48 * HOUR) =>
  utimesSync(path, ago(ms), ago(ms));

describe("FsSkillCacheGateway ensure", () => {
  it("writes exactly the set's files, read only, and gives the folders with `shared` last", async () => {
    const set = sample();

    await expect(gateway.ensure(set, load)).resolves.toEqual([
      join(root, set.setHash, "builder"),
      join(root, set.setHash, "shared"),
    ]);
    expectWhole(set);
    expect(readdirSync(root)).toEqual([set.setHash]);
  });

  it("reuses a whole set without loading, and marks it as used now", async () => {
    const set = sample();
    const first = await gateway.ensure(set, load);
    age(join(root, set.setHash));
    load.mockClear();

    await expect(gateway.ensure(set, load)).resolves.toEqual(first);

    expect(load).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(statSync(join(root, set.setHash)).mtimeMs).toBeGreaterThan(
      Date.now() - 60_000,
    );
  });

  const alphaDir = (dir: string) => join(dir, "builder/skills/alpha");
  const skillMd = (dir: string) => join(alphaDir(dir), "SKILL.md");

  it.each([
    [
      "a file changed by hand",
      (dir: string) => {
        chmodSync(skillMd(dir), 0o644);
        writeFileSync(skillMd(dir), "changed");
        chmodSync(skillMd(dir), 0o444);
      },
    ],
    ["a file added", (dir: string) => write(join(alphaDir(dir), "x.md"), "x")],
    ["a file deleted", (dir: string) => rmSync(skillMd(dir))],
    [
      "an extra empty directory",
      (dir: string) => mkdirSync(join(alphaDir(dir), "empty")),
    ],
    [
      "an extra plugin folder",
      (dir: string) => write(join(dir, "other/skills/x/SKILL.md"), "x"),
    ],
  ])("warns and rewrites a set with %s", async (_what, damage) => {
    const set = sample();
    await gateway.ensure(set, load);
    damage(join(root, set.setHash));

    await gateway.ensure(set, load);

    expect(warn).toHaveBeenCalled();
    expectWhole(set);
  });

  it("warns and replaces a link in the set, leaving its target", async () => {
    const set = sample();
    await gateway.ensure(set, load);
    const outside = join(parent, "outside/secret.md");
    write(outside, "secret");
    symlinkSync(
      join(parent, "outside"),
      join(alphaDir(join(root, set.setHash)), "linked"),
    );

    await gateway.ensure(set, load);

    expect(warn).toHaveBeenCalled();
    expectWhole(set);
    expect(readFileSync(outside, "utf8")).toBe("secret");
  });

  it("replaces a file that is a link to the same text", async () => {
    const set = sample();
    await gateway.ensure(set, load);
    const outside = join(parent, "same.md");
    write(outside, "# alpha\n");
    const file = skillMd(join(root, set.setHash));
    rmSync(file);
    symlinkSync(outside, file);

    await gateway.ensure(set, load);

    expect(warn).toHaveBeenCalled();
    expectWhole(set);
    expect(readFileSync(outside, "utf8")).toBe("# alpha\n");
  });

  it("replaces a set path that is a link with a real folder", async () => {
    const set = sample();
    await gateway.ensure(set, load);
    const dir = join(root, set.setHash);
    const other = join(parent, "other");
    renameSync(dir, other);
    symlinkSync(other, dir);
    const before = entries(other);

    await gateway.ensure(set, load);

    expectWhole(set);
    expect(entries(other)).toEqual(before);
  });

  it("leaves one whole set when two gateways write it at once", async () => {
    const set = sample();
    const second = new FsSkillCacheGateway(root, content, warn);

    const [a, b] = await Promise.all([
      gateway.ensure(set, load),
      second.ensure(set, load),
    ]);

    expect(a).toEqual(b);
    expectWhole(set);
    expect(readdirSync(root)).toEqual([set.setHash]);
  });

  it("loads each skill once when called twice at once", async () => {
    const set = sample();

    await Promise.all([gateway.ensure(set, load), gateway.ensure(set, load)]);

    expect(load).toHaveBeenCalledTimes(2);
  });

  it("rejects files that do not have the skill's contentHash, leaving nothing", async () => {
    const set = sample();
    loaded.set(set.items[1]?.skill.skillId ?? "", [
      { path: "SKILL.md", text: "other" },
    ]);

    await expect(gateway.ensure(set, load)).rejects.toThrow();
    expect(entries(root)).toEqual([]);
  });

  const refuses = async (set: SkillSet) => {
    await expect(gateway.ensure(set, load)).rejects.toThrow(SkillRefusedError);
    expect(readdirSync(parent).filter((name) => name !== "cache")).toEqual([]);
  };

  it.each(["../x", "a/b"])("refuses the skill name `%s`", async (name) => {
    await refuses(setOf(item("builder", name, filesOf("x"))));
  });

  it.each(["..", "a/b", ""])("refuses the folder `%s`", async (folder) => {
    await refuses(setOf(item(folder, "alpha")));
  });

  it.each(["..", "A".repeat(64), "a".repeat(63)])(
    "refuses the setHash `%s`",
    async (setHash) => {
      await refuses({ ...sample(), setHash });
    },
  );

  it.each([
    ["../x", () => "../x"],
    ["/x", () => join(parent, "x")],
    ["a/../../x", () => "a/../../x"],
    ["a/../../../../../x", () => "a/../../../../../x"],
  ])("refuses the file path `%s`", async (_what, path) => {
    const files = [...filesOf("alpha"), { path: path(), text: "x" }];

    await refuses(setOf(item("builder", "alpha", files)));
  });

  it("refuses two contents under one folder and name", async () => {
    await refuses(
      setOf(item("builder", "alpha"), item("builder", "alpha", filesOf("b"))),
    );
  });
});

describe("FsSkillCacheGateway sweep", () => {
  const written = async (name: string) => {
    const set = setOf(item("builder", name));
    await gateway.ensure(set, load);
    return set.setHash;
  };

  it("deletes only an old set that is not kept", async () => {
    const locked = await written("locked");
    const recent = await written("recent");
    const old = await written("old");
    age(join(root, locked));
    age(join(root, old));

    await expect(gateway.sweep(new Set([locked]), HOUR)).resolves.toBe(1);

    expect(readdirSync(root).sort()).toEqual([locked, recent].sort());
  });

  it("deletes temporary folders older than one day, without counting them", async () => {
    const old = `.${"a".repeat(64)}-${randomUUID()}`;
    const young = `.${"a".repeat(64)}-${randomUUID()}`;
    write(join(root, old, "builder/skills/alpha/SKILL.md"), "x");
    write(join(root, young, "builder/skills/alpha/SKILL.md"), "x");
    age(join(root, old));
    age(join(root, young), HOUR);

    await expect(gateway.sweep(new Set(), 60_000)).resolves.toBe(0);

    expect(readdirSync(root)).toEqual([young]);
  });

  it("never deletes what is not its own", async () => {
    const fileAtTop = "b".repeat(64);
    const notSkills = "c".repeat(64);
    const link = "d".repeat(64);
    const tmpLink = `.${"e".repeat(64)}-${randomUUID()}`;
    const target = join(parent, "target");
    write(join(root, "file.txt"), "x");
    write(join(root, "notes/a.md"), "x");
    write(join(root, fileAtTop, "a.md"), "x");
    write(join(root, notSkills, "builder/other/a.md"), "x");
    write(join(target, "builder/skills/alpha/SKILL.md"), "x");
    symlinkSync(target, join(root, link));
    symlinkSync(target, join(root, tmpLink));
    for (const name of ["file.txt", "notes", fileAtTop, notSkills]) {
      age(join(root, name));
    }
    age(target);
    for (const name of [link, tmpLink]) {
      lutimesSync(join(root, name), ago(48 * HOUR), ago(48 * HOUR));
    }
    const before = [entries(root), entries(target)];

    await expect(gateway.sweep(new Set(), HOUR)).resolves.toBe(0);

    expect([entries(root), entries(target)]).toEqual(before);
  });

  it("gives 0 for a root that does not exist", async () => {
    await expect(gateway.sweep(new Set(), HOUR)).resolves.toBe(0);
  });
});
