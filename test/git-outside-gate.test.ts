// A git command that would read a file outside the repo is denied.
// Everything is made up and lives in temp folders.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FeatureAction } from "../src/core/gate/domain/model/action.ts";
import { describeDecision } from "../src/core/gate/domain/model/gate-result.ts";
import { AGENTS } from "./definitions.ts";
import { prolog } from "./prolog.ts";
import { loadSpecs } from "./support/definitions.ts";

const agentsDir = AGENTS;
const specs = loadSpecs(agentsDir);
const { gate } = prolog(agentsDir);

const top = mkdtempSync(join(tmpdir(), "git-outside-"));
const repo = join(top, "repo");
const workdir = join(repo, "data", "worktrees", "w");

function put(file: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "MADEUP\n");
}

for (const dir of [repo, workdir]) {
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: dir, stdio: "pipe" });
}
put(join(repo, "data", "externals", "a.token"));
for (const f of ["README.md", "msg.txt", "src/a.ts", "docs/d.md"]) {
  put(join(workdir, f));
}
put(join(workdir, ".github", "ci.yml"));

beforeAll(() => {
  vi.spyOn(process, "cwd").mockReturnValue(repo);
});
afterAll(() => {
  vi.restoreAllMocks();
  rmSync(top, { recursive: true, force: true });
});

const answer = async (agent: string, command: string) => {
  const spec = specs.find((s) => s.id === agent);
  if (!spec) throw new Error(`no agent ${agent}`);
  return gate.decide({
    agent,
    spec,
    action: { kind: "tool", tool: "Bash", input: { command } },
    workdir,
    thread: { id: "task:t_1", hops: 0, turns: 0 },
  });
};
const decide = async (agent: string, command: string) =>
  (await answer(agent, command)).decision;

const builderDenied = [
  "git diff /dev/null ../../external?/a.toke?",
  "git diff docs ../..",
  "git diff /etc/hostname /dev/null",
  "git diff ~/a ~/b",
  "git diff -- /dev/null /tmp/x",
  "git diff /dev/null .?/.?/x",
  "git commit -F /tmp/x",
  "git commit --file=../x",
  "git commit -aF/tmp/x",
  "git add --pathspec-from-file=/tmp/x",
  "git merge origin/main -F /tmp/x",
  "git fetch ../other main",
  "git fetch /tmp/other",
  "git diff --src-prefix -S ../../external?/a.toke? README.md",
  "git commit --allow-empty --trail -m -F ../../external?/a.toke?",
  "git diff -S '/api/' main",
  "git grep -f /tmp/x",
  "git log -O /tmp/x",
  "git show -O/tmp/x",
  "git commit --templ /tmp/x",
  "git commit -? /tmp/x",
];

const scoutDenied = [
  "git blame --contents ../../ext*/a* README.md",
  "git blame --contents=/tmp/x README.md",
  "git blame --cont /tmp/x README.md",
  "git blame --ignore-revs-file=/tmp/x README.md",
  "git ls-files -o -X /tmp/x",
  "git blame --src-prefix -L --contents ../../external?/a.toke? README.md",
  "git blame -L '/^x/,+3' src/a.ts",
];

/** Each denied command with an option nobody knows after its subcommand. */
const behindUnknown = (commands: string[]) =>
  ["--made-up-option", "--made-up-option -m", "--made-up-option -S"].flatMap(
    (extra) => commands.map((c) => c.replace(/^git \S+/, `$& ${extra}`)),
  );

describe("a git command that reads a file outside the repo", () => {
  it.each(builderDenied)("is denied to builder: %s", async (command) => {
    expect(await decide("builder", command)).toBe("deny");
  });

  it.each(scoutDenied)("is denied to scout: %s", async (command) => {
    expect(await decide("scout", command)).toBe("deny");
  });

  it.each(behindUnknown(builderDenied))(
    "is denied to builder behind an unknown option: %s",
    async (command) => {
      expect(await decide("builder", command)).toBe("deny");
    },
  );

  it.each(behindUnknown(scoutDenied))(
    "is denied to scout behind an unknown option: %s",
    async (command) => {
      expect(await decide("scout", command)).toBe("deny");
    },
  );
});

describe("a git command that stays in the repo", () => {
  it.each([
    "git diff",
    "git diff main..HEAD",
    "git diff origin/main...HEAD --stat",
    "git diff HEAD~3..HEAD -- src/a.ts",
    "git diff a...b",
    "git diff ..HEAD",
    "git diff HEAD..",
    "git diff /dev/null src/a.ts",
    "git diff -- .github/*",
    "git log main..HEAD",
    "git log --grep=/api -S../x",
    "git show HEAD~1:src/a.ts",
    "git grep -n '../' src",
    "git grep /api/ -- src",
    'git commit -m "/api keeps ~ and .. paths"',
    "git commit -F msg.txt",
    "git fetch origin",
    "git merge origin/main --no-edit",
    "git diff HEAD~2:src/a.ts HEAD:src/a.ts",
    "git diff :/text",
    "git diff -- . ':(exclude)src/a.ts'",
    "git diff --relative HEAD",
    'git commit -am "see ../x and /etc/hosts"',
    'git commit -m "-F reads /etc/x"',
    'git commit -m "Title" -m "- [x] see a/../b"',
    'git commit -m "- ignore *.log" -m "/api is served"',
    "git grep -F '/api/' -- src",
    "git grep -nF '../x' src",
    "git log -F --grep=/api",
    "git merge origin/main -X theirs",
  ])("is not denied to builder: %s", async (command) => {
    expect(await decide("builder", command)).not.toBe("deny");
  });

  it.each(["git blame --contents src/a.ts README.md"])(
    "is not denied to scout: %s",
    async (command) => {
      expect(await decide("scout", command)).not.toBe("deny");
    },
  );
});

// A shell glob can expand to an option, or to a path outside the repo.
const wildcardOptions = [
  "git add *",
  "git add *.ts",
  "git commit --allow-empty ?F ../../external?/a.toke?",
  "git commit --allow-empty -?\\ a/../../../external?/a.toke?",
  "git log ??output=x",
  "git commit ??no-verify -m x",
  'git add "-"*',
  "git add [ab].ts",
];

describe("a git word whose wildcard can become an option", () => {
  it.each(wildcardOptions)("is denied by its rule: %s", async (command) => {
    expect(await answer("builder", command)).toMatchObject({
      decision: "deny",
      rule: "git_wildcard_option/1",
    });
  });

  it("is denied by its rule to scout too", async () => {
    expect(await answer("scout", "git log ??output=x")).toMatchObject({
      decision: "deny",
      rule: "git_wildcard_option/1",
    });
  });

  it("tells the agent to write ./* instead", async () => {
    const result = await answer("builder", "git add *");
    expect(describeDecision(result)).toContain("./*");
  });

  it("is denied in an eval case's command too", async () => {
    const result = await gate.decide({
      agent: "evals:e_1",
      action: {
        kind: "eval_check",
        target: "builder",
        command: "git log ??output=x",
      } as unknown as FeatureAction,
    });
    expect(result.decision).toBe("deny");
  });

  it.each([
    "git add ./*.ts",
    "git add ./*",
    "git add src/*.ts",
    'git commit -m "- ignore *.log"',
    'git commit -m "*"',
    "git log --grep='*x'",
    "git add \\*",
    "git grep -n '?' -- src",
  ])("is not denied when it cannot: %s", async (command) => {
    expect(await decide("builder", command)).not.toBe("deny");
  });
});
