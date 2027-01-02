// No search or read reaches the outside callers' token folder, data/externals.
// Everything is made up and lives in temp folders.
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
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

const temps: string[] = [];
afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

/** `<temp>/repo`, a git repository with a made-up token in data/externals. */
function makeRepo(ignore: boolean) {
  const top = mkdtempSync(join(tmpdir(), "token-folder-"));
  temps.push(top);
  const repo = join(top, "repo");
  const ext = join(repo, "data", "externals");
  mkdirSync(ext, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: repo, stdio: "pipe" });
  writeFileSync(join(ext, "made-up.token"), "MADEUP\n");
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src", "a.ts"), "// MADEUP\n");
  if (ignore) writeFileSync(join(repo, ".gitignore"), "data/\n");
  return { top, repo, ext };
}

const { top, repo, ext } = makeRepo(true);
const bare = makeRepo(false).repo;
// The server runs in its repo and saves the tokens below it, which is how a
// search from above any project is known to hold them.
beforeAll(() => {
  vi.spyOn(process, "cwd").mockReturnValue(repo);
});
const link = join(repo, "link");
const note = join(repo, "note.txt");
const workdir = join(repo, "data", "worktrees", "w");
symlinkSync(ext, link);
symlinkSync(join(ext, "made-up.token"), note);
mkdirSync(workdir, { recursive: true });

const decide = async (agent: string, action: unknown) => {
  const spec = specs.find((s) => s.id === agent);
  if (!spec) throw new Error(`no agent ${agent}`);
  const r = await gate.decide({
    agent,
    spec,
    action: action as GateInput["action"],
    workdir,
    thread: { id: "task:t_1", hops: 0, turns: 0 },
  });
  return r.decision;
};
const tool = (name: string, input: Record<string, unknown>) => ({
  kind: "tool",
  tool: name,
  input,
});
const grep = (path: string, glob?: string) =>
  tool("Grep", { pattern: ".", path, ...(glob && { glob }) });
const glob = (pattern: string, path?: string) =>
  tool("Glob", { pattern, ...(path && { path }) });
const read = (file_path: string) => tool("Read", { file_path });
const bash = (command: string) => tool("Bash", { command });

describe("the token folder", () => {
  it.each([
    ["the folder", grep(ext)],
    ["a symlink to the folder", grep(link)],
    ["the root with glob **", grep(repo, "**")],
  ])(
    "is closed to every agent: Grep of %s",
    async (_name, action) => {
      const open: string[] = [];
      for (const { id } of specs) {
        if ((await decide(id, action)) !== "deny") open.push(id);
      }
      expect(open).toEqual([]);
    },
    60_000,
  );

  it.each([
    ["Grep of the folder with a trailing slash", grep(`${ext}/`)],
    ["Grep of the folder, relative", grep("../../externals")],
    ["Grep of data", grep(join(repo, "data"))],
    ["Glob * in the folder", glob("*", ext)],
    ["LS of the folder", tool("LS", { path: ext })],
    ["Read of a symlink to the token", read(note)],
    ["Read through a symlink to the folder", read(`${link}/made-up.token`)],
    ...[
      "*",
      "**/*",
      "data/externals",
      "**/externals/*",
      "*.toke?",
      "*.ts,**",
    ].map((g): [string, object] => [
      `Grep of the root with glob ${g}`,
      grep(repo, g),
    ]),
    ["Grep of the root's parent with glob **", grep(top, "**")],
    ["plain Grep of a repo that does not ignore data/", grep(bare)],
    // Linux always has /proc mounted below /.
    ["Grep of / with glob proc/**/*", grep("/", "proc/**/*")],
    ["plain Grep of /, which has mounts below it", grep("/")],
    ["Glob of dat?/externals/*", glob(`${repo}/dat?/externals/*`)],
    ...[
      `git grep --no-index . ${ext}`,
      "git grep --no-index . .",
      `git diff --no-index /dev/null ${ext}/a.token`,
      `git diff /dev/null ${ext}/a.token`,
      "git diff /dev/null ../../externals/a.token",
      "git grep --untracked --no-exclude-standard foo",
    ].map((c): [string, object] => [`Bash ${c}`, bash(c)]),
  ])("is closed to builder: %s", async (_name, action) => {
    expect(await decide("builder", action)).toBe("deny");
  });

  it.each([
    ["plain Grep of the root", grep(repo)],
    ["plain Grep of the root's parent", grep(top)],
    ["Grep of / with glob *.ts", grep("/", "*.ts")],
    ["plain Grep of its worktree", grep(workdir)],
    ["Grep of the root with glob *.ts", grep(repo, "*.ts")],
    ["Grep of the root with glob **/*.{ts,tsx}", grep(repo, "**/*.{ts,tsx}")],
    ["Glob **/* of the root", glob("**/*", repo)],
    ["LS of the root", tool("LS", { path: repo })],
    ["Read of a source file", read(join(repo, "src", "a.ts"))],
    ["Read in data/externals-old", read(join(repo, "data/externals-old/x"))],
    ["Bash git grep foo", bash("git grep foo")],
    ["Bash git diff", bash("git diff")],
    [
      "Bash git commit naming the folder",
      bash('git commit -m "Keep data/externals out"'),
    ],
  ])("leaves builder's %s alone", async (_name, action) => {
    expect(await decide("builder", action)).not.toBe("deny");
  });
});

/** The SDK's binary, which is ripgrep when its argv0 is `rg`. */
function ripgrep(): string | undefined {
  try {
    const require = createRequire(import.meta.url);
    const sdk = createRequire(
      require.resolve("@anthropic-ai/claude-agent-sdk"),
    );
    const pkg = sdk.resolve(
      "@anthropic-ai/claude-agent-sdk-linux-x64/package.json",
    );
    const bin = join(dirname(pkg), "claude");
    return existsSync(bin) ? bin : undefined;
  } catch {
    return undefined;
  }
}

describe("why a plain Grep is allowed", () => {
  const bin = ripgrep();

  it.skipIf(!bin)(
    "the SDK's ripgrep skips the ignored token unless a glob matches it",
    () => {
      const found = (path: string, g?: string) => {
        const args = ["--hidden", "--glob", "!.git", "-l", "MADEUP", path];
        const r = spawnSync(
          bin as string,
          [...args, ...(g ? ["--glob", g] : [])],
          { argv0: "rg", cwd: repo, encoding: "utf8" },
        );
        return {
          source: r.stdout.includes("a.ts"),
          token: r.stdout.includes("made-up.token"),
        };
      };
      expect(found(repo)).toEqual({ source: true, token: false });
      expect(found(top)).toEqual({ source: true, token: false });
      expect(found(repo, "**").token).toBe(true);
      expect(found(repo, "*.ts").token).toBe(false);
    },
    60_000,
  );
});
