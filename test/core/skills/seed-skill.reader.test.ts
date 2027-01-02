import {
  type Dirent,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsSeedSkillReader } from "../../../src/features/skills/adapters/out/fs/fs-seed-skill.reader.ts";
import { tempDir, write } from "../fakes/definition-folders.ts";

let root: string;
let folder: string;

beforeEach(() => {
  root = tempDir("seed-skill");
  folder = join(root, "definitions");
  mkdirSync(folder);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const skill = (path: string, text = "# Skill\n") =>
  write(join(folder, path, "SKILL.md"), text);
const tags = (text: string) => write(join(folder, "skills/tags.json"), text);
const all = () => new FsSeedSkillReader(folder).all();
const names = () => all().skills.map((s) => s.name);
const file = (text: string) => [{ path: "SKILL.md", text }];

describe("FsSeedSkillReader", () => {
  it("reads the skills of the three roots, sorted by name", () => {
    skill("skills/zeta", "z");
    skill("shared/skills/mid", "m");
    write(join(folder, "shared/skills/mid/refs/a.md"), "a");
    skill("agents/dev/skills/alpha", "a");

    const found = all();

    expect(found.skills).toEqual([
      { name: "alpha", files: file("a") },
      {
        name: "mid",
        files: [...file("m"), { path: "refs/a.md", text: "a" }],
      },
      { name: "zeta", files: file("z") },
    ]);
    expect(found.problems).toEqual([]);
  });

  it("finds nothing, without a problem, when the roots are missing", () => {
    expect(all()).toEqual({ skills: [], tags: new Map(), problems: [] });
  });

  it("takes the copy in skills/ over the others, without a problem", () => {
    skill("skills/review", "store");
    skill("shared/skills/review", "shared");
    skill("agents/dev/skills/review", "agent");

    const found = all();

    expect(found.skills).toEqual([{ name: "review", files: file("store") }]);
    expect(found.problems).toEqual([]);
  });

  it("counts equal copies in shared and agents once", () => {
    skill("shared/skills/review");
    skill("agents/dev/skills/review");
    skill("agents/qa/skills/review");

    const found = all();

    expect(found.skills).toEqual([
      { name: "review", files: file("# Skill\n") },
    ]);
    expect(found.problems).toEqual([]);
  });

  it.each([
    ["text", "agents/qa/skills/review/SKILL.md"],
    ["an extra file", "agents/qa/skills/review/extra.md"],
  ])("leaves out copies that differ by %s", (_, changed) => {
    skill("shared/skills/review");
    skill("agents/qa/skills/review");
    write(join(folder, changed), "different");
    skill("skills/other");

    const found = all();

    expect(found.skills.map((s) => s.name)).toEqual(["other"]);
    expect(found.problems.map((p) => p.at)).toEqual(["review"]);
  });

  it.each([
    [
      "a link inside it",
      "skills/bad",
      () => {
        skill("skills/bad");
        writeFileSync(join(root, "outside.md"), "out");
        symlinkSync(join(root, "outside.md"), join(folder, "skills/bad/l.md"));
      },
    ],
    [
      "invalid UTF-8",
      "shared/skills/bad",
      () => {
        skill("shared/skills/bad");
        writeFileSync(
          join(folder, "shared/skills/bad/x.md"),
          Buffer.from([0xff, 0xfe]),
        );
      },
    ],
    [
      "a folder that is a link",
      "agents/dev/skills/bad",
      () => {
        write(join(root, "elsewhere/SKILL.md"), "out");
        mkdirSync(join(folder, "agents/dev/skills"), { recursive: true });
        symlinkSync(
          join(root, "elsewhere"),
          join(folder, "agents/dev/skills/bad"),
        );
      },
    ],
  ])("leaves out a skill with %s and reads the others", (_, at, broken) => {
    broken();
    skill("skills/good");

    const found = all();

    expect(found.skills.map((s) => s.name)).toEqual(["good"]);
    expect(found.problems.length).toBeGreaterThan(0);
    for (const problem of found.problems) {
      expect(problem.at.startsWith(at), problem.at).toBe(true);
    }
  });

  it("ignores a plain file directly in a root", () => {
    for (const path of ["skills", "shared/skills", "agents/dev/skills"]) {
      write(join(folder, path, "README.md"), "read me");
    }
    skill("skills/good");

    expect(names()).toEqual(["good"]);
    expect(all().problems).toEqual([]);
  });

  it("gives the tags of skills/tags.json by skill name", () => {
    tags('{ "review": ["testing", "ui"], "plan": ["planning"] }');

    const found = all();

    expect(found.tags).toEqual(
      new Map([
        ["review", ["testing", "ui"]],
        ["plan", ["planning"]],
      ]),
    );
    expect(found.problems).toEqual([]);
  });

  it("gives no tags, without a problem, when tags.json is absent", () => {
    skill("skills/good");

    const found = all();

    expect(found.tags).toEqual(new Map());
    expect(found.problems).toEqual([]);
  });

  it.each(["{ nope", "[]", '"ui"', "null"])(
    "reports tags.json holding %j and gives no tags",
    (text) => {
      skill("skills/good");
      tags(text);

      const found = all();

      expect(found.problems.map((p) => p.at)).toEqual(["skills/tags.json"]);
      expect(found.tags).toEqual(new Map());
      expect(found.skills.map((s) => s.name)).toEqual(["good"]);
    },
  );

  it("reports an unknown tag and drops only it", () => {
    tags('{ "review": ["testing", "nope", "ui"], "plan": ["planning"] }');

    const found = all();

    expect(found.problems.length).toBeGreaterThan(0);
    expect(found.tags.get("review")).toEqual(["testing", "ui"]);
    expect(found.tags.get("plan")).toEqual(["planning"]);
  });

  it("reports tags that are not a list and keeps the other names", () => {
    tags('{ "review": "testing", "plan": ["planning"] }');

    const found = all();

    expect(found.problems.length).toBeGreaterThan(0);
    expect(found.tags.get("review") ?? []).toEqual([]);
    expect(found.tags.get("plan")).toEqual(["planning"]);
  });

  it("does not depend on the working directory", () => {
    skill("skills/good");
    write(join(root, "skills/decoy/SKILL.md"), "decoy");
    const reader = new FsSeedSkillReader(folder);
    const before = reader.all();
    const cwd = process.cwd();
    try {
      process.chdir(root);

      expect(reader.all()).toEqual(before);
      expect(before.skills.map((s) => s.name)).toEqual(["good"]);
    } finally {
      process.chdir(cwd);
    }
  });

  it("reads every skill of this repository once, without a problem", () => {
    const repo = resolve(import.meta.dirname, "../../..");
    const entries = (path: string): Dirent[] =>
      existsSync(path) ? readdirSync(path, { withFileTypes: true }) : [];
    const dirs = (path: string) =>
      entries(path)
        .filter((e) => e.isDirectory())
        .map((e) => e.name);
    const expected = new Set(
      [
        "skills",
        "shared/skills",
        ...dirs(join(repo, "agents")).map((id) => `agents/${id}/skills`),
      ].flatMap((path) => dirs(join(repo, path))),
    );

    const found = new FsSeedSkillReader(repo).all();

    expect(expected.size).toBeGreaterThan(0);
    expect(found.problems).toEqual([]);
    expect(found.skills.map((s) => s.name)).toEqual([...expected].sort());
  });
});
