import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { splitFrontmatter } from "../../../src/adapters/out/definitions/frontmatter.ts";
import {
  textSha256,
  YamlSkillContentGateway,
} from "../../../src/features/skills/adapters/out/json/yaml-skill-content.gateway.ts";
import { checkSkill } from "../../../src/features/skills/domain/model/skill-check.ts";

const ABC_SHA =
  "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const EMPTY_SHA =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

const sha = (text: string) =>
  createHash("sha256").update(text, "utf8").digest("hex");
const file = (path: string, text = "notes") => ({ path, text });
const md = (head = "name: demo\ndescription: Cuts a release.") =>
  `---\n${head}\n---\nDo the thing.\n`;
const main = (text = md()) => file("SKILL.md", text);
const read = (...files: { path: string; text: string }[]) =>
  new YamlSkillContentGateway().read(files);

describe("the content hash of a skill", () => {
  it("does not depend on the order of the files", () => {
    const files = [main(), file("a.md", "one"), file("b.md", "two")];
    const first = read(...files);
    const second = read(...[...files].reverse());
    expect(second.contentHash).toBe(first.contentHash);
    expect(second.files).toEqual(first.files);
  });

  it("sorts the files in code unit order", () => {
    const paths = ["a/b.md", "a-b.md", "SKILL.md", "B.md"];
    const found = read(...paths.map((path) => file(path)));
    expect(found.files.map((f) => f.path)).toEqual([
      "B.md",
      "SKILL.md",
      "a-b.md",
      "a/b.md",
    ]);
  });

  it.each([
    ["one byte of a text", file("a.md", "onf")],
    ["one character of a path", file("b.md", "one")],
  ])("changes with %s", (_name, changed) => {
    const before = read(main(), file("a.md", "one"));
    expect(read(main(), changed).contentHash).not.toBe(before.contentHash);
  });

  it("is the SHA-256 of the version line and each path and text hash", () => {
    const expected =
      "ea0bc3d7869dee098e874ffe038df8f3757c2e3bcfb03fbb008bb5759369a0c0";
    const spelled = `skill-v1\nSKILL.md\0${ABC_SHA}\nref/empty.md\0${EMPTY_SHA}\n`;
    expect(sha(spelled)).toBe(expected);
    const found = read(file("ref/empty.md", ""), file("SKILL.md", "abc"));
    expect(found.contentHash).toBe(expected);
  });
});

describe("the files of a skill", () => {
  it("carry their text, its SHA-256 and its length in UTF-8 bytes", () => {
    expect(read(file("b.md", "é€"), file("a.md", "abc")).files).toEqual([
      { path: "a.md", text: "abc", sha256: ABC_SHA, bytes: 3 },
      { path: "b.md", text: "é€", sha256: sha("é€"), bytes: 5 },
    ]);
  });

  it("are hashed by textSha256", () => {
    expect(textSha256("abc")).toBe(ABC_SHA);
  });
});

describe("the frontmatter and description of a skill", () => {
  it("trims the description", () => {
    const text = md("description: |\n\n  Cuts a release.\n");
    expect(read(main(text)).description).toBe("Cuts a release.");
  });

  it.each([
    ["is missing", "name: demo"],
    ["is a number", "description: 7"],
    ["is a list", "description: [a]"],
    ["has no mapping to be in", "- a"],
  ])("has an empty description when it %s", (_name, head) => {
    expect(read(main(md(head))).description).toBe("");
  });

  it("gives the frontmatter data", () => {
    expect(read(main()).frontmatter).toEqual({
      data: { name: "demo", description: "Cuts a release." },
    });
  });

  it.each([
    ["an empty block", "---\n---\nBody.\n"],
    ["CRLF line ends", "---\r\nname: demo\r\n---\r\nBody.\r\n"],
    ["spaces around the fences", " --- \nname: demo\n --- \nBody.\n"],
  ])("reads %s as splitFrontmatter does", (_name, text) => {
    const { data } = splitFrontmatter(text, "SKILL.md");
    expect(read(main(text)).frontmatter).toEqual({ data });
  });

  it.each([
    ["no files", []],
    ["no SKILL.md", [file("notes.md", md())]],
    ["no frontmatter block", [main("Do the thing.\n")]],
    ["an unclosed block", [main("---\ndescription: x\nDo the thing.\n")]],
    ["invalid YAML", [main(md("description: [unclosed"))]],
  ])("reports a problem, without throwing, for %s", (_name, files) => {
    const found = read(...files);
    expect(found.frontmatter).toEqual({ problem: expect.any(String) });
    expect(found.description).toBe("");
  });

  it("gives what checkSkill takes", () => {
    const { files, frontmatter } = read(main(), file("ref/a.md"));
    const skill = { name: "demo", scope: "global", files, frontmatter };
    expect(checkSkill(skill, [])).toEqual([]);
  });
});

describe("the content of the skills of this repository", () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const within = (dir: string) =>
    existsSync(join(root, dir)) ? readdirSync(join(root, dir)) : [];
  const skillFiles = () =>
    [
      "skills",
      "shared/skills",
      ...within("agents").map((agent) => `agents/${agent}/skills`),
    ].flatMap((dir) =>
      existsSync(join(root, dir))
        ? readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
            .filter((path) => /(^|\/)SKILL\.md$/.test(path))
            .map((path) => join(root, dir, path))
        : [],
    );

  it("has the frontmatter that splitFrontmatter reads", () => {
    const paths = skillFiles();
    expect(paths.length).toBeGreaterThan(0);
    for (const path of paths) {
      const text = readFileSync(path, "utf8");
      const data = splitFrontmatter(text, path).data as { description: string };
      const found = read(main(text));
      expect(found.frontmatter, path).toEqual({ data });
      expect(found.description, path).toBe(data.description.trim());
    }
  });
});
