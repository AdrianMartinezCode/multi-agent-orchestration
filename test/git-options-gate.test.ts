// Two core rules over Bash (ADR 0190), asked over the project's real agents:
// git options that write a file or run a program are denied, and so is a
// command with words the shell would rewrite. Every agent gets the same answer
// (test/rules-golden.json has a few of these for each of them).
import { describe, expect, it } from "vitest";
import { AGENTS } from "./definitions.ts";
import { prolog } from "./prolog.ts";
import { loadSpecs } from "./support/definitions.ts";

const agentsDir = AGENTS;
const specs = loadSpecs(agentsDir);
const { gate } = prolog(agentsDir);

const ask = async (agent: string, command: string, extra: string[] = []) => {
  const spec = specs.find((s) => s.id === agent);
  if (!spec) throw new Error(`no agent ${agent}`);
  const r = await gate.decide({
    agent,
    spec: { ...spec, bash: [...spec.bash, ...extra] },
    action: { kind: "tool", tool: "Bash", input: { command } },
    workdir: "/srv/app/data/worktrees/w",
  });
  return `${r.decision} ${r.rule}`;
};

/** Each command with its answer, so a failure names the commands. */
const answers = async (agent: string, list: string[], extra?: string[]) => {
  const out: Record<string, string> = {};
  for (const c of list) out[c] = await ask(agent, c, extra);
  return out;
};
const all = (list: string[], answer: string) =>
  Object.fromEntries(list.map((c) => [c, answer]));

const GIT = "deny git_writes_or_runs/1";
const SHELL = "deny shell_expansion/1";
const PASS = "allow bash_allowed/2";
const IFS = "$" + "{IFS}";

describe("git options that write a file or run a program", () => {
  it("are denied in every spelling git accepts", async () => {
    const list = [
      "git log -1 --output=out.txt",
      "git log -1 --output out.txt",
      "git log -1 --outp=out.txt",
      "git log -1 --format=format:text --output=out.txt",
      'git log -1 "--output=out.txt"',
      "git log -1 --out'put'=out.txt",
      "git log -1 \\--output=out.txt",
      "git log --grep -- --output=out.txt",
      "git show --output=out.txt",
      "git diff --output=out.txt",
      "git diff --ext-diff",
      "git log -p --ext-diff",
      "git blame --output=out.txt a.txt",
      "git diff --outpu?=out.txt",
      "git grep --textconv foo",
      "git grep --open-files-in-pager=less foo",
      "git grep --open=less foo",
      "git grep --op=less foo",
      "git grep -Oless foo",
      "git grep -O foo",
      "git grep -nOless foo",
      "git grep '-nOless' foo",
      "git grep -e foo -Oless",
      "git grep -f -e --open=less foo",
      "git fetch --upload-pack=x . HEAD",
      "git fetch --upload-pack x . HEAD",
      "git fetch --upl=x . HEAD",
      "git push --receive-pack=x origin claude/x",
      "git push --rece=x origin claude/x",
      "git push --exec=x origin claude/x",
      "git push --e=x origin claude/x",
    ];
    expect(await answers("ops", list)).toEqual(all(list, GIT));
  }, 60_000);

  it("are denied before the subcommand, for an agent that may run any git", async () => {
    const list = [
      "git -c core.pager=less log",
      "git -C sub -c core.pager=less log",
      "git --git-dir .git -c core.pager=less log",
      "git --config-env=core.pager=X log",
      "git --config-env core.pager=X log",
      "git --exec-path=bin log",
      "git -C sub log --output=out.txt",
    ];
    expect(await answers("scout", list, ["git"])).toEqual(all(list, GIT));
    const fine = ["git -C sub log --oneline", "git --no-pager log -p"];
    expect(await answers("scout", fine, ["git"])).toEqual(all(fine, PASS));
  }, 60_000);

  it("are read after --shallow-file and its value", async () => {
    const list = ["git --shallow-file commit log --output=out.txt"];
    expect(await answers("scout", list, ["git"])).toEqual(all(list, GIT));
  });

  it("include -x of rebase and -o of archive and format-patch", async () => {
    const list = [
      "git rebase -x make main",
      "git rebase -xmake main",
      "git rebase -ix make main",
      "git archive -o out HEAD",
      "git archive -oout HEAD",
      "git archive -vo out HEAD",
      "git format-patch -o out -1",
      "git format-patch -oout -1",
      "git format-patch -so out -1",
    ];
    expect(await answers("scout", list, ["git"])).toEqual(all(list, GIT));
  }, 60_000);

  it("leave -x and -o alone where they are not those options", async () => {
    const list = [
      "git rebase -i main",
      "git rebase -Xtheirs main",
      "git rebase -sx main",
      "git format-patch -Oorder.txt -1",
      "git format-patch -1 HEAD",
      "git archive --format=tar HEAD",
    ];
    expect(await answers("scout", list, ["git"])).toEqual(all(list, PASS));
  }, 60_000);

  it("are not read after a -- that ends the options of git grep", async () => {
    const list = ["git grep -n -- --output", "git grep -niw -- -Oless"];
    expect(await answers("debugger", list)).toEqual(all(list, PASS));
  });

  it("are read after a -- that may be a value, and by git log", async () => {
    const list = [
      "git grep -f -- --output",
      "git grep -A -- -Oless foo",
      "git grep -ne -- -Oless",
      "git log -n -- --output=out.txt",
    ];
    expect(await answers("debugger", list)).toEqual(all(list, GIT));
  }, 60_000);

  it("leave normal git commands alone", async () => {
    const list = [
      "git log --oneline -5 --format=%h",
      'git log --format="%h --output %s" -p --stat',
      "git log --grep=--output",
      "git log -S--output -- src/a.ts",
      "git log -- --output",
      "git log --output-indicator-new=+ -p",
      "git diff --stat --text -- src",
      "git diff --no-ext-diff --exit-code",
      "git diff -Oorder.txt",
      "git show HEAD:src/a.ts",
      "git blame -L 1,5 a.txt",
      "git status --untracked-files=no",
      'git grep -n "the --output flag"',
      "git grep -n -e --output -- src",
      "git grep -ne --open-files-in-pager",
      "git grep -e-Oless",
      "git grep -eO src",
      "git grep --only-matching foo",
      'git commit -m "Deny --output and -c"',
      'git commit -m "--output"',
      "git commit -c HEAD",
    ];
    expect(await answers("debugger", list)).toEqual(all(list, PASS));
    const fetch = ["git fetch --unshallow origin", "git fetch origin main"];
    expect(await answers("ops", fetch)).toEqual(all(fetch, PASS));
  }, 60_000);
});

describe("a command with words the shell would rewrite", () => {
  const list = [
    "git push origin {--force,HEAD:claude/x}",
    "git push origin {main,HEAD:claude/x}",
    `git push origin HEAD:claude/x${IFS}--force`,
    `git push origin claude/x${IFS}main`,
    "git push origin claude/x$IFS'main'",
    "git push origin claude/{x,y}",
    "gh pr create {--repo,other/repo} --title x --body y",
    "git commit {-n,-m} fix",
    "git commit $'-n' -m fix",
    "git commit --no-verif{y,y} -m fix",
    `git commit -m fix ${IFS}-n`,
    "git commit -m fix $UNSET_X-n",
    'git commit -m "costs $HOME"',
    "git show HEAD@{1}",
    "ls $HOME",
  ];
  it.each(["builder", "ops"])("is denied to %s", async (id) => {
    expect(await answers(id, list)).toEqual(all(list, SHELL));
  });

  it("passes when quotes keep the shell from it", async () => {
    const quoted = [
      "git show 'HEAD@{1}'",
      'git show "HEAD@{1}"',
      "git commit -m 'costs $5 {a,b}'",
      'git commit -m "costs \\$5"',
      "git grep -n 'foo$'",
      "git grep -n foo$",
      "git grep -n \\{a",
      "ls src/*.ts",
    ];
    expect(await answers("debugger", quoted)).toEqual(all(quoted, PASS));
  });
});

describe("what eval-designer may stage", () => {
  it("includes the three folders that hold cases, under agentbus", async () => {
    const list = [
      "git add agentbus/evals",
      "git add agentbus/agents",
      "git add agentbus/teams",
    ];
    expect(await answers("eval-designer", list)).toEqual(all(list, PASS));
  });

  it("excludes the old root folders and the rest of the repo", async () => {
    const outside = await ask("eval-designer", "make build");
    expect(outside).not.toBe(PASS);
    const list = [
      "git add evals",
      "git add agents",
      "git add teams",
      "git add agentbus",
      "git add agentbus/rules",
      "git add src",
    ];
    expect(await answers("eval-designer", list)).toEqual(all(list, outside));
  });
});

describe("no_verify_skip", () => {
  it("covers every agent that may commit", async () => {
    const commits = specs.filter((s) => s.bash.includes("git commit"));
    expect(commits.map((s) => s.id)).toContain("eval-designer");
    expect(commits.map((s) => s.id)).toContain("onboarding-lead");
    for (const { id } of commits) {
      for (const c of ["git commit -n -m x", "git commit --no-verify -m x"]) {
        expect(await ask(id, c)).toMatch(/^deny .+:no_verify_skip$/);
      }
      expect(await ask(id, "git commit -m x")).toBe(PASS);
    }
  }, 60_000);

  it("covers git merge, where -n only hides the stat", async () => {
    const NO = "deny team:dev:no_verify_skip";
    const list = [
      "git merge origin/main --no-verify",
      "git merge --ff-only --no-verif x",
    ];
    expect(await answers("builder", list)).toEqual(all(list, NO));
    const fine = [
      "git merge origin/main",
      "git merge --ff-only x",
      "git merge origin/main -n",
      "git merge origin/main --no-verify-signatures",
    ];
    expect(await answers("builder", fine)).toEqual(all(fine, PASS));
  });
});
