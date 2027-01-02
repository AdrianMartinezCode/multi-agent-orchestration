// A tool path is judged as the path the tool opens: spaces trimmed, `~` the
// home folder, relative from the workdir, `..` and symlinks followed; what
// cannot be resolved for certain is denied. All files are made up, in temp.
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { GateInput } from "../src/core/gate/domain/model/gate-input.ts";
import { AGENTS } from "./definitions.ts";
import { prolog } from "./prolog.ts";
import { loadSpecs } from "./support/definitions.ts";

const agentsDir = AGENTS;
const specs = loadSpecs(agentsDir);
const { gate } = prolog(agentsDir);

/** The temp home folder, holding the server's repo and another project. */
const home = realpathSync(mkdtempSync(join(tmpdir(), "tool-path-")));
const server = join(home, "server");
const workdir = join(server, "data", "worktrees", "w");
const ext = join(home, "proj", "data", "externals");
const outside = join(home, "elsewhere");

function put(file: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "MADEUP\n");
}

for (const repo of [server, join(home, "proj")]) {
  mkdirSync(repo);
  execFileSync("git", ["init", "-q"], { cwd: repo, stdio: "pipe" });
  writeFileSync(join(repo, ".gitignore"), "data/\n");
}
put(join(ext, "made-up.token"));
put(join(server, "data", "evals-holdout", "builder", "case.md"));
put(join(workdir, "src", "a.ts"));
put(join(workdir, "x"));
put(join(workdir, "ml-heldout", "made-up.txt"));
put(join(outside, "deep", "made-up.txt"));
put(join(outside, "x"));
put(join(home, "notes.txt"));
symlinkSync(ext, join(workdir, "tokens"));
symlinkSync(outside, join(workdir, "out"));
symlinkSync(join(outside, "not-there"), join(workdir, "dangling"));
symlinkSync(join(outside, "deep"), join(workdir, "link"));
const linkedWorkdir = join(home, "linked-w");
symlinkSync(workdir, linkedWorkdir);

const oldHome = process.env.HOME;
beforeAll(() => {
  process.env.HOME = home;
  vi.spyOn(process, "cwd").mockReturnValue(server);
});
afterAll(() => {
  process.env.HOME = oldHome;
  vi.restoreAllMocks();
  rmSync(home, { recursive: true, force: true });
});

const decide = async (agent: string, action: unknown, dir = workdir) => {
  const spec = specs.find((s) => s.id === agent);
  if (!spec) throw new Error(`no agent ${agent}`);
  const r = await gate.decide({
    agent,
    spec,
    action: action as GateInput["action"],
    workdir: dir,
    thread: { id: "task:t_1", hops: 0, turns: 0 },
  });
  return r.decision;
};
const tool = (name: string, input: Record<string, unknown>) => ({
  kind: "tool",
  tool: name,
  input,
});
const grep = (path?: string, glob?: string) =>
  tool("Grep", { pattern: ".", ...(path && { path }), ...(glob && { glob }) });
const glob = (pattern: string, path?: string) =>
  tool("Glob", { pattern, ...(path && { path }) });
const read = (file_path: string) => tool("Read", { file_path });
const write = (file_path: string) => tool("Write", { file_path, content: "x" });

describe("a tool path is judged as the path the tool opens", () => {
  it.each([
    ["Grep of a data folder under ~", grep("~/proj/data")],
    ["Grep of a data folder under ~ with glob **", grep("~/proj/data", "**")],
    ["Grep of the token folder, leading space", grep(` ${ext}`)],
    ["Grep of a data folder, leading space", grep(` ${dirname(ext)}`)],
    ["Grep of a symlink, leading space", grep(` ${join(workdir, "tokens")}`)],
    ["Read of ~user/x", read("~user/x")],
    ["Read of link/../x where link leads elsewhere", read("link/../x")],
    ["Grep of the server data folder under ~", grep("~/server/data")],
    ["Glob of the server data folder under ~", glob("**", "~/server/data")],
    ["Write through a symlink leading outside", write("out/new.txt")],
    ["Write through a dangling symlink leading outside", write("dangling")],
    ["Write to ~/x", write("~/x")],
  ])("denies builder's %s", async (_name, action) => {
    expect(await decide("builder", action)).toBe("deny");
  });

  it.each([
    ["~", grep("~")],
    ["an outside folder, leading space", grep(` ${outside}`)],
    ["a symlink leading outside the worktree", grep("out")],
  ])("denies reviewer's Grep of %s", async (_name, action) => {
    expect(await decide("reviewer", action)).toBe("deny");
  });

  it.each(["model-evaluator", "ml-engineer"])(
    "does not allow %s's Grep of ml-heldout with an absolute glob",
    async (agent) => {
      const action = grep(join(workdir, "ml-heldout"), "/*");
      expect(await decide(agent, action)).not.toBe("allow");
    },
  );

  it.each([
    ["Grep of a relative folder", grep("src")],
    ["Grep of an absolute folder", grep(join(workdir, "src"))],
    ["Read of a relative file", read("src/a.ts")],
    ["Read of an absolute file", read(join(workdir, "src", "a.ts"))],
    ["Glob of a relative pattern", glob("src/**/*.ts")],
    ["Glob of an absolute folder", glob("**/*.ts", workdir)],
    ["Read of ~/notes.txt", read("~/notes.txt")],
    ["Write of a new file in a new subfolder", write("new/sub/file.ts")],
  ])("does not deny builder's %s", async (_name, action) => {
    expect(await decide("builder", action)).not.toBe("deny");
  });

  it.each([
    ["the worktree", grep(workdir)],
    ["its working folder", grep()],
    ["a relative subfolder", grep("src")],
  ])("does not deny reviewer's Grep of %s", async (_name, action) => {
    expect(await decide("reviewer", action)).not.toBe("deny");
  });

  it.each([
    ["a relative path", "new.ts"],
    ["an absolute path", join(linkedWorkdir, "new.ts")],
  ])(
    "does not deny a Write by %s when the workdir is a symlink",
    async (_name, path) => {
      const decision = await decide("builder", write(path), linkedWorkdir);
      expect(decision).not.toBe("deny");
    },
  );
});
