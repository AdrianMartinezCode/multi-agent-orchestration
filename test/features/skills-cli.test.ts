// `pnpm cli skills`, end to end on a real SQLite file.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../../src/main/cli-main.ts";
import { skillMd } from "../core/skills/support/skill-use-cases.ts";
import { Harness } from "../harness.ts";

let h: Harness;
beforeEach(() => {
  h = new Harness();
  h.writeAgent("builder", []);
});
afterEach(() => {
  vi.restoreAllMocks();
  h.cleanup();
});

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(
    ["--db", h.dbPath, "--agents", join(h.root, "agents"), "skills", ...args],
    { out: (l) => out.push(l), err: (l) => err.push(l) },
  );
  const all = [...out, ...err].join("\n");
  return { code, text: out.join("\n"), all, lines: all.split("\n") };
}

/** Runs a command that has to work. */
async function ok(...args: string[]) {
  const ran = await cli(...args);
  expect(ran.code, ran.all).toBe(0);
  return ran;
}
/** Runs a command that has to be refused, without a stack trace. */
async function refused(...args: string[]) {
  const ran = await cli(...args);
  expect(ran.code, ran.all).toBe(1);
  expect(ran.all).not.toContain("    at ");
  return ran;
}
const json = async (...args: string[]) =>
  JSON.parse((await ok(...args, "--json")).text);
const names = async (...args: string[]): Promise<string[]> =>
  (await json("list", ...args)).skills.map(
    (s: { skill: { name: string } }) => s.skill.name,
  );

/** Makes the folder `<root>/<at>` hold these files, and gives its path. */
function folder(at: string, files: Record<string, string>) {
  const dir = join(h.root, at);
  rmSync(dir, { recursive: true, force: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

/** A good skill's folder, whose name is not the skill's. */
const source = (name: string, body?: string, more?: Record<string, string>) =>
  folder(`src-${name}`, {
    "SKILL.md": skillMd(name, `Does ${name}.`, body),
    ...more,
  });
const add = (name: string, ...args: string[]) =>
  ok("add", source(name), ...args);
const change = (name: string, body: string, ...args: string[]) =>
  ok("change", name, source(name, body), "--why", body, ...args);
const seed = (name: string) =>
  folder(`skills/${name}`, { "SKILL.md": skillMd(name, `Does ${name}.`) });
const read = (path: string) => readFileSync(path, "utf8");

describe("cli skills", () => {
  it("says on an empty list how to fill the store", async () => {
    expect((await ok("list")).all).toContain("skills sync");
    expect(await json("list")).toEqual({ skills: [] });
  });

  it("syncs the seed folders, and says when all is up to date", async () => {
    seed("alpha");
    seed("beta");

    const first = (await ok("sync")).all;
    expect(first).toContain("alpha");
    expect(first).toContain("beta");
    expect(await names()).toEqual(["alpha", "beta"]);
    expect((await ok("sync")).all).toContain("up to date");
  });

  it("never syncs on a list or a show", async () => {
    seed("alpha");

    expect(await names()).toEqual([]);
    await refused("show", "alpha");
    expect(await names()).toEqual([]);
  });

  it("reports a broken seed on sync and stores the others", async () => {
    seed("good");
    folder("skills/broken", { "SKILL.md": "---\nname: [\n---\nBody.\n" });

    const ran = await refused("sync");

    expect(ran.lines.some((l) => l.includes("broken"))).toBe(true);
    expect(await names()).toEqual(["good"]);
  });

  it("adds a folder under the name SKILL.md gives", async () => {
    await add("demo");

    expect(await names()).toEqual(["demo"]);
    expect((await ok("list")).text).toContain("demo");
  });

  it("prints every problem of a refused add, and stores nothing", async () => {
    const dir = folder("bad", {
      "SKILL.md":
        "---\nname: bad\ndescription: Bad.\nallowed-tools: Bash\n---\nRun !`date`.\n",
    });

    const ran = await refused("add", dir);

    const key = ran.lines.findIndex((l) => l.includes("allowed-tools"));
    const shell = ran.lines.findIndex((l) => l.includes("shell"));
    expect(key, ran.all).toBeGreaterThanOrEqual(0);
    expect(shell, ran.all).toBeGreaterThanOrEqual(0);
    expect(key).not.toBe(shell);
    expect(await names()).toEqual([]);
  });

  it("names what an export wrote when another folder is refused", async () => {
    await add("alpha");
    await add("beta");
    folder("out/alpha", { "SKILL.md": "Mine.\n" });

    const ran = await refused("export", "--to", join(h.root, "out"));

    expect(ran.text).toContain("exported beta version 1");
    expect(ran.text).not.toContain("exported alpha");
  });

  it("refuses a folder without a SKILL.md, and one that is not there", async () => {
    const dir = folder("plain", { "notes.md": "Notes.\n" });

    const plain = await refused("add", dir);
    const none = await refused("add", join(h.root, "none"));

    expect(plain.all).toContain("SKILL.md");
    expect(none.all).toContain("It cannot be read");
    expect(await names()).toEqual([]);
  });

  it("shows a skill's text, or one of its files", async () => {
    const dir = source("demo", "Cut the release.", {
      "references/notes.md": "Only in the notes.\n",
    });
    await ok("add", dir);

    const shown = (await ok("show", "demo")).text;
    for (const part of ["demo", "Does demo.", "Cut the release."]) {
      expect(shown).toContain(part);
    }
    const file = await ok("show", "demo", "--file", "references/notes.md");
    expect(file.text).toContain("Only in the notes.");
    expect(file.text).not.toContain("Cut the release.");
  });

  it("prints lists, a skill and its versions as JSON", async () => {
    await add("demo");

    expect(await json("list")).toMatchObject({
      skills: [{ skill: { name: "demo" }, usedBy: [] }],
    });
    expect(await json("show", "demo")).toMatchObject({
      skill: { name: "demo", publishedVersion: 1 },
      version: { version: 1, by: { kind: "human", id: "human" } },
      versions: [{ version: 1 }],
      drafts: [],
      decisions: [{ version: 1, kind: "published" }],
      usedBy: [],
    });
    expect(await json("versions", "demo")).toMatchObject({
      skill: { name: "demo" },
      versions: [{ version: 1 }],
    });
    expect((await ok("versions", "demo")).text).toContain("1");
  });

  it("says which files a change adds, changes and removes", async () => {
    await ok("add", source("demo", "One.", { "references/old.md": "Old.\n" }));
    const next = source("demo", "Two.", { "references/new.md": "New.\n" });

    const ran = await ok("change", "demo", next, "--why", "Better.");

    for (const line of [
      "added references/new.md",
      "changed SKILL.md",
      "removed references/old.md",
    ]) {
      expect(ran.all).toContain(line);
    }
    expect(await json("show", "demo")).toMatchObject({
      version: { version: 2, why: "Better." },
    });
  });

  it("prints the warnings of a change", async () => {
    await add("demo");

    const ran = await change("demo", "Line.\n".repeat(501));

    expect(ran.lines.some((l) => l.startsWith("warning:"))).toBe(true);
  });

  it("bases a change on the latest version unless --base says", async () => {
    await add("demo");
    await change("demo", "Two.");
    await change("demo", "Three.");

    expect(await json("show", "demo")).toMatchObject({
      version: { version: 3, basedOn: 2 },
    });
    const stale = source("demo", "Four.");
    await refused("change", "demo", stale, "--why", "Late.", "--base", "1");
    expect((await json("versions", "demo")).versions).toHaveLength(3);
  });

  it("publishes, rejects and rolls back versions", async () => {
    await add("demo");
    const published = async () =>
      (await json("show", "demo")).skill.publishedVersion;

    await change("demo", "Two.", "--draft");
    expect(await published()).toBe(1);
    await ok("publish", "demo@2");
    expect(await published()).toBe(2);
    await change("demo", "Three.", "--draft");
    await ok("reject", "demo@3");
    expect(await json("show", "demo")).toMatchObject({ drafts: [] });
    expect(await published()).toBe(2);
    await ok("publish", "demo@1");
    expect(await published()).toBe(1);
  });

  it("needs a version to publish", async () => {
    await add("demo", "--draft");

    expect((await cli("publish", "demo")).code).toBe(2);
    expect((await json("show", "demo@1")).skill.publishedVersion).toBeNull();
  });

  it("archives and restores, and lists the archived with --all", async () => {
    await add("demo");

    await ok("archive", "demo");
    expect(await names()).toEqual([]);
    expect(await names("--all")).toEqual(["demo"]);
    await ok("restore", "demo");
    expect(await names()).toEqual(["demo"]);
  });

  it("tags skills, and filters the list by tag, scope and drafts", async () => {
    await add("tagged", "--tags", "ops,ui");
    await add("retagged");
    await add("waiting", "--draft");
    await add("local", "--scope", "project:x");

    await ok("tag", "retagged", "review");

    expect(await names("--tag", "ops")).toEqual(["tagged"]);
    expect(await names("--tag", "review")).toEqual(["retagged"]);
    expect(await names("--drafts")).toEqual(["waiting"]);
    expect(await names("--scope", "project:x")).toEqual(["local"]);
  });

  it("exports skills to folders and leaves other things there", async () => {
    await add("alpha");
    await add("beta");
    const to = folder("out", { "keep.txt": "mine", "other/SKILL.md": "mine" });

    await ok("export", "alpha", "--to", to);
    expect(read(join(to, "alpha/SKILL.md"))).toBe(
      skillMd("alpha", "Does alpha."),
    );
    expect(existsSync(join(to, "beta"))).toBe(false);
    await ok("export", "--to", to);
    expect(read(join(to, "beta/SKILL.md"))).toBe(skillMd("beta", "Does beta."));
    expect(read(join(to, "keep.txt"))).toBe("mine");
    expect(read(join(to, "other/SKILL.md"))).toBe("mine");
  });

  it("replaces a folder that differs only with --force", async () => {
    await add("demo");
    const to = folder("out", { "demo/SKILL.md": "edited" });

    await refused("export", "demo", "--to", to);
    expect(read(join(to, "demo/SKILL.md"))).toBe("edited");
    await ok("export", "demo", "--to", to, "--force");
    expect(read(join(to, "demo/SKILL.md"))).toBe(skillMd("demo", "Does demo."));
  });

  it("exports only published global skills", async () => {
    await add("shared");
    await add("waiting", "--draft");
    await add("local", "--scope", "project:x");
    const to = join(h.root, "out");

    await ok("export", "--to", to);

    expect(existsSync(join(to, "shared/SKILL.md"))).toBe(true);
    expect(existsSync(join(to, "waiting"))).toBe(false);
    expect(existsSync(join(to, "local"))).toBe(false);
  });

  it("needs --to to export", async () => {
    await add("demo");

    expect((await cli("export", "demo")).code).toBe(2);
  });

  it("finds nothing changed in a change from an export", async () => {
    await add("demo");
    const to = join(h.root, "out");
    await ok("export", "--to", to);

    const ran = await refused("change", "demo", join(to, "demo"), "--why", "x");

    expect(ran.all).toContain("Nothing changed");
  });
});
