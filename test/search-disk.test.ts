// What a search can reach of data/externals through another name of a folder
// or through a mount below it. The disk is faked because tests cannot mount.
// Everything is made up and lives in temp folders.
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type Disk, searchFacts } from "../src/adapters/swipl/search-facts.ts";

const top = realpathSync(mkdtempSync(join(tmpdir(), "search-disk-")));
const repo = join(top, "repo");
const data = join(repo, "data");
const workdir = join(data, "worktrees", "w");
const alias = join(top, "alias");

mkdirSync(join(data, "externals"), { recursive: true });
mkdirSync(workdir, { recursive: true });
mkdirSync(alias);
execFileSync("git", ["init", "-q"], { cwd: repo, stdio: "pipe" });
writeFileSync(join(repo, ".gitignore"), "data/\n");
writeFileSync(join(data, "externals", "made-up.token"), "MADEUP\n");

beforeAll(() => {
  vi.spyOn(process, "cwd").mockReturnValue(repo);
});
afterAll(() => {
  vi.restoreAllMocks();
  rmSync(top, { recursive: true, force: true });
});

/** A disk where each key of `aliases` is another name of its value. */
const disk = (
  aliases: Record<string, string> = {},
  mounts: string[] = [],
): Disk => ({
  identity: (path) => aliases[path] ?? path,
  mounts: () => mounts,
});

const below = (first: string) => ({
  name: "tokens_below",
  args: [first, "open"],
});
const globbed = { name: "search_glob", args: ["*.md"] };

describe("a search of another name of a folder above the tokens", () => {
  it.each([
    ["the repo", repo, "data"],
    ["the repo's parent", top, "repo"],
  ])("holds them when it is %s", (_name, folder, first) => {
    const names = disk({ [alias]: folder });
    const facts = searchFacts("Grep", { path: alias }, repo, names);
    expect(facts).toContainEqual(below(first));
  });

  it("holds nothing when it is no such name and has no mounts", () => {
    expect(searchFacts("Grep", { path: alias }, repo, disk())).toEqual([]);
  });
});

describe("a search of a folder with a mount below it", () => {
  const mounted = disk({}, [`${alias}/m`]);

  it("may hold the tokens: Grep", () => {
    const facts = searchFacts("Grep", { path: alias }, repo, mounted);
    expect(facts).toEqual([below("")]);
  });

  it("may hold the tokens: Grep with a glob", () => {
    const args = { path: alias, glob: "*.md" };
    const facts = searchFacts("Grep", args, repo, mounted);
    expect(facts).toEqual([below(""), globbed]);
  });

  it("may hold the tokens: Glob", () => {
    const args = { path: alias, pattern: "*.md" };
    const facts = searchFacts("Glob", args, repo, mounted);
    expect(facts).toEqual([below(""), globbed]);
  });

  it("names no first folder even when the tokens are below it", () => {
    const mounts = disk({}, [`${top}/m`]);
    const facts = searchFacts("Grep", { path: top }, repo, mounts);
    expect(facts).toEqual([below("")]);
  });

  it.each([
    ["at the searched folder itself", alias],
    ["below a sibling that starts with the same text", `${alias}x/m`],
  ])("is not one with a mount %s", (_name, mount) => {
    const mounts = disk({}, [mount]);
    expect(searchFacts("Grep", { path: alias }, repo, mounts)).toEqual([]);
  });

  it("is left alone inside the workdir", () => {
    const mounts = disk({}, [`${workdir}/m`]);
    expect(searchFacts("Grep", { path: workdir }, workdir, mounts)).toEqual([]);
  });
});

describe.each([
  ["a worktree", workdir],
  ["the repo", repo],
])("a search from %s", (_name, from) => {
  const realPaths = (tool: string, path: string) => {
    const names = disk({ [alias]: data });
    const facts = searchFacts(tool, { path, pattern: "*" }, from, names);
    return facts.filter((f) => f.name === "real_path");
  };

  it.each(["Grep", "Glob", "LS"])(
    "tells another name of data/ by its own name: %s",
    (tool) => {
      expect(realPaths(tool, alias)).toEqual([
        { name: "real_path", args: [data] },
      ]);
    },
  );

  it.each(["Grep", "Glob", "LS"])(
    "adds no real_path for a folder with no other name: %s",
    (tool) => {
      expect(realPaths(tool, top)).toEqual([]);
    },
  );

  it.each(["Grep", "Glob", "LS"])(
    "adds no real_path for data/ by its own name: %s",
    (tool) => {
      expect(realPaths(tool, data)).toEqual([]);
    },
  );
});
