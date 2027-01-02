// The bughunt team's own rules, on the real agents/ folder: the lead and its
// crawler write only under bughunt/, the lead hands tasks to a fixed set of
// agents and merges without skipping hooks, and the crawler delegates nothing.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FsAgentFolderReader as Agent } from "../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import { loadTeams } from "../src/adapters/out/definitions/teams.ts";
import type { Action } from "../src/core/gate/domain/model/action.ts";
import type { GateInput } from "../src/core/gate/domain/model/gate-input.ts";
import { AGENTS } from "./definitions.ts";
import { prolog } from "./prolog.ts";

const LEAD = "bughunt-lead";
const CRAWLER = "bug-crawler";
const WORK = "/home/u/work/target";

const { gate } = prolog(AGENTS);
// Loaded inside each test, so a missing agent fails that test and not the file.
const agent = (id: string) => new Agent({ dir: join(AGENTS, id) });
const load = (id: string) => agent(id).load();
const decide = (id: string, action: Action) =>
  gate.decide({
    agent: id,
    action,
    spec: load(id),
    workdir: WORK,
  } as GateInput);

const tool = (name: string, input: Record<string, unknown>): Action => ({
  kind: "tool",
  tool: name,
  input,
});
const edit = (path: string) => tool("Write", { file_path: path, content: "x" });
const bash = (command: string) => tool("Bash", { command });
const task = (to: string): Action => ({
  kind: "create_task",
  agent: to,
  input: "do it",
});
const codeTools = async (id: string) => [
  ...(await agent(id).loadWithCode()).tools.keys(),
];

describe("the bughunt team", () => {
  it("team:bughunt loads, led by bughunt-lead, with only bug-crawler", () => {
    const team = loadTeams(AGENTS).teams.find((t) => t.id === "bughunt");
    expect(team?.lead).toBe(LEAD);
    // The loader counts the lead among the members.
    expect(team?.members).toEqual([LEAD, CRAWLER]);
  });
});

describe("the bughunt lead's agent file", () => {
  it("is a sonnet agent that leads one bughunt at a time under a ceiling", () => {
    expect(load(LEAD)).toMatchObject({
      id: LEAD,
      model: "sonnet",
      effort: "high",
      maxBudgetUsd: 50,
      maxConcurrentTasks: 1,
      acceptsTasksFrom: ["human", "external:*"],
      canMessage: [],
      web: false,
      kind: "instantiated",
    });
    expect(load(LEAD).skills?.map((s) => s.name)).toEqual([
      "shared:running-workflows",
      "shared:reporting-behaviour",
    ]);
  });

  it("runs only read commands, git merge --no-edit and git merge --abort", () => {
    expect(load(LEAD).bash).toEqual([
      "ls",
      "git status",
      "git log",
      "git diff",
      "git show",
      "git rev-parse",
      "git merge --no-edit",
      "git merge --abort",
    ]);
  });

  it("has the repo_outline and repo_commands tools", async () => {
    await expect(codeTools(LEAD)).resolves.toEqual(
      expect.arrayContaining(["repo_outline", "repo_commands"]),
    );
  });
});

describe("the bug crawler's agent file", () => {
  it("is an opus agent that takes tasks only from bughunt-lead", () => {
    expect(load(CRAWLER)).toMatchObject({
      id: CRAWLER,
      model: "opus",
      effort: "high",
      maxBudgetUsd: 4,
      maxConcurrentTasks: 3,
      acceptsTasksFrom: [LEAD],
    });
    expect(load(CRAWLER).skills?.map((s) => s.name)).toEqual([
      "crawl-method",
      "shared:reporting-behaviour",
    ]);
  });

  it("has the repo_outline and repo_commands tools", async () => {
    await expect(codeTools(CRAWLER)).resolves.toEqual(
      expect.arrayContaining(["repo_outline", "repo_commands"]),
    );
  });
});

describe("what the bughunt lead may do", () => {
  it("edits files under bughunt/ in its worktree", async () => {
    await expect(decide(LEAD, edit("bughunt/x/run.md"))).resolves.toMatchObject(
      { decision: "allow" },
    );
  });

  it("edits nothing else", async () => {
    await expect(decide(LEAD, edit("src/a.ts"))).resolves.toEqual({
      decision: "deny",
      rule: `${LEAD}:bughunt_only`,
    });
  });

  it("hands tasks to the agents of a bughunt", async () => {
    for (const to of [
      "scout",
      "verifier",
      "debugger",
      "builder",
      "reviewer",
      "ux-evaluator",
      CRAWLER,
    ]) {
      await expect(decide(LEAD, task(to)), to).resolves.toMatchObject({
        decision: "allow",
      });
    }
  });

  it("denies a task for any other agent", async () => {
    // researcher accepts anyone, so only the lead's own list refuses it.
    await expect(decide(LEAD, task("researcher"))).resolves.toEqual({
      decision: "deny",
      rule: `${LEAD}:bughunt_agents`,
    });
    // ops takes no task from an agent at all.
    await expect(decide(LEAD, task("ops"))).resolves.toEqual({
      decision: "deny",
      rule: "accepts_tasks/2",
    });
  });

  it("merges a branch and aborts a merge", async () => {
    for (const command of [
      "git merge --no-edit agent/x",
      "git merge --abort",
    ]) {
      await expect(decide(LEAD, bash(command)), command).resolves.toMatchObject(
        {
          decision: "allow",
        },
      );
    }
  });

  it("never skips hooks on a merge", async () => {
    await expect(
      decide(LEAD, bash("git merge --no-edit --no-verify agent/x")),
    ).resolves.toEqual({
      decision: "deny",
      rule: `${LEAD}:no_verify_skip`,
    });
  });

  it("never pushes", async () => {
    await expect(decide(LEAD, bash("git push origin x"))).resolves.toEqual({
      decision: "deny",
      rule: "bash_allowed/2",
    });
  });
});

describe("what the bug crawler may do", () => {
  it("edits files under bughunt/ in its worktree", async () => {
    await expect(
      decide(CRAWLER, edit("bughunt/x/findings.md")),
    ).resolves.toMatchObject({ decision: "allow" });
  });

  it("edits nothing else", async () => {
    await expect(decide(CRAWLER, edit("src/a.ts"))).resolves.toEqual({
      decision: "deny",
      rule: `${CRAWLER}:bughunt_only`,
    });
  });

  it("delegates nothing", async () => {
    await expect(decide(CRAWLER, task("scout"))).resolves.toEqual({
      decision: "deny",
      rule: `${CRAWLER}:no_delegation`,
    });
  });

  it("reads files in another worktree", async () => {
    await expect(
      decide(
        CRAWLER,
        tool("Read", { file_path: "/home/u/work/other-worktree/src/a.ts" }),
      ),
    ).resolves.toMatchObject({ decision: "allow" });
  });
});

describe("what the debugger may do in a bughunt", () => {
  it("lists tracked files with git ls-files, as the scout does", async () => {
    await expect(
      decide("debugger", bash("git ls-files")),
    ).resolves.toMatchObject({ decision: "allow" });
  });
});
