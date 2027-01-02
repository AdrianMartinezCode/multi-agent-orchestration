// The real gate over the real eval-labeller: it reads the repo of its turn and
// its label item, submits a label, and nothing else.
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentSpec } from "../../../src/core/agent/domain/model/agent-spec.ts";
import type { GateInput } from "../../../src/core/gate/domain/model/gate-input.ts";
import { AGENTS } from "../../definitions.ts";
import { prolog } from "../../prolog.ts";
import { loadSpecs } from "../../support/definitions.ts";

const agentsDir = AGENTS;
const specs = loadSpecs(agentsDir);
const spec = (): AgentSpec => {
  const s = specs.find((x) => x.id === "eval-labeller");
  if (!s) throw new Error("no agent eval-labeller");
  return s;
};
const { gate } = prolog(agentsDir);

const REPO = "/tmp/x/repo";
const OWN = "/srv/app/data/worktrees/w";

const decide = async (action: unknown, workdir = REPO) =>
  (
    await gate.decide({
      agent: "eval-labeller",
      spec: spec(),
      action: action as GateInput["action"],
      workdir,
      thread: { id: "task:t_1", hops: 0, turns: 0 },
    })
  ).decision;

const tool = (name: string, input: Record<string, unknown> = {}) => ({
  kind: "tool",
  tool: name,
  input,
});
const read = (path: string) => tool("Read", { file_path: path });
const grep = (input: Record<string, unknown>) =>
  tool("Grep", { pattern: "foo", ...input });
const bash = (command: string) => tool("Bash", { command });

describe("what eval-labeller may do", () => {
  it.each([
    ["get_label_item", { kind: "get_label_item" }],
    ["submit_label", { kind: "submit_label", verdict: "pass" }],
    ["the turn", { kind: "turn" }],
    ["ToolSearch", tool("ToolSearch", { query: "label" })],
  ])("allows %s", async (_name, action) => {
    expect(await decide(action)).toBe("allow");
  });

  it.each([
    ["Read src/a.ts", read(`${REPO}/src/a.ts`)],
    ["Read an agent definition", read(`${REPO}/agents/builder/agent.md`)],
    ["Read feature source", read(`${REPO}/src/features/evals/index.ts`)],
    ["Grep path=src", grep({ path: "src" })],
    ["Grep path=src glob=*.ts", grep({ path: "src", glob: "*.ts" })],
    ["Glob src/**/*.ts", tool("Glob", { pattern: "src/**/*.ts" })],
    ["Grep path=agentbus/rules", grep({ path: "agentbus/rules" })],
    ["Grep path=agentbus/evals", grep({ path: "agentbus/evals" })],
    [
      "Read an agent definition under agentbus/",
      read(`${REPO}/agentbus/agents/builder/agent.md`),
    ],
  ])("allows %s", async (_name, action) => {
    expect(await decide(action)).toBe("allow");
  });

  it.each([
    "git log --oneline -n 20",
    "git log --stat main..HEAD",
    "git show --stat abc123",
    "git show abc123 -- src/a.ts",
    "git show abc123:src/a.ts",
    "git grep -n foo -- src",
    "git grep -n -e foo HEAD -- src test",
  ])("allows `%s`", async (command) => {
    expect(await decide(bash(command))).toBe("allow");
  });

  it.each([
    ["Read src/a.ts", read(`${OWN}/src/a.ts`)],
    ["Read an agent definition", read(`${OWN}/agents/builder/agent.md`)],
    ["Grep path=src", grep({ path: "src" })],
    ["Glob src/**/*.ts", tool("Glob", { pattern: "src/**/*.ts" })],
  ])("allows %s in its own checkout under data/", async (_name, action) => {
    expect(await decide(action, OWN)).toBe("allow");
  });

  // A Claude agent's agentbus call is judged first under its MCP tool name.
  it.each([
    ["get_label_item", {}],
    ["submit_label", { verdict: "pass" }],
  ])("allows the MCP call mcp__agentbus__%s", async (name, input) => {
    expect(await decide(tool(`mcp__agentbus__${name}`, input))).toBe("allow");
  });
});

describe("what eval-labeller may not do", () => {
  it.each([
    ["send", { kind: "send_message", to: "lead", body: "hi" }],
    ["remember", { kind: "remember", scope: "role", topic: "t", note: "n" }],
    ["recall", { kind: "recall", query: "t" }],
    ["forget", { kind: "forget", scope: "role", topic: "t" }],
    [
      "ask_human",
      { kind: "ask_human", question: "Ok?", options: [], multiple: false },
    ],
    ["create_task", { kind: "create_task", agent: "scout", input: "look" }],
    ["report_behaviour", { kind: "report_behaviour", summary: "s" }],
    ["update_task", { kind: "update_task", state: "completed" }],
    ["list_label_queue", { kind: "list_label_queue" }],
    ["get_calibration", { kind: "get_calibration" }],
    ["get_eval_run", { kind: "get_eval_run", run: "e_1" }],
    ["get_eval_item", { kind: "get_eval_item", item: "t_1:overall" }],
    ["Edit", tool("Edit", { file_path: `${REPO}/src/a.ts` })],
    ["Write", tool("Write", { file_path: `${REPO}/src/a.ts` })],
    ["WebFetch", tool("WebFetch", { url: "https://example.com" })],
    ["Skill", tool("Skill", { skill: "x" })],
    ["Agent", tool("Agent", { subagent_type: "general-purpose" })],
  ])("denies %s", async (_name, action) => {
    expect(await decide(action)).toBe("deny");
  });

  it.each([
    "send_message",
    "create_task",
    "remember",
    "recall",
    "ask_human",
    "report_behaviour",
    "list_tasks",
    "get_task",
    "list_label_queue",
    "get_calibration",
    "get_eval_run",
    "get_eval_item",
    "record_finding",
    "list_findings",
    "get_scorecard",
    "list_eval_runs",
    "get_task_trace",
    "sample_tasks",
    "list_reports",
    "close_report",
    "get_self_measures",
    "conclude_run",
    "propose_change",
    "run_eval",
  ])("denies the MCP call mcp__agentbus__%s", async (name) => {
    expect(await decide(tool(`mcp__agentbus__${name}`))).toBe("deny");
  });

  it("denies the MCP call mcp__agentbus__update_task", async () => {
    const call = tool("mcp__agentbus__update_task", { state: "completed" });
    expect(await decide(call)).toBe("deny");
  });

  it.each([
    `${REPO}/data/agents.db`,
    `${REPO}/copy.db`,
    `${REPO}/data/worktrees/o/x.ts`,
    `${REPO}/evals-holdout/x`,
    `${REPO}/docs/research/evals/r.md`,
    `${REPO}/agents/builder/evals/c.yaml`,
    `${REPO}/teams/dev/evals/c.yaml`,
    `${REPO}/agentbus/agents/builder/evals/c.yaml`,
    `${REPO}/agentbus/teams/dev/evals/c.yaml`,
    `${REPO}/plugins/p/agents/a/evals/c.yaml`,
    join(homedir(), ".claude", "x.json"),
    "/other/repo/data/x",
    "/etc/passwd",
  ])("denies Read of %s", async (path) => {
    expect(await decide(read(path))).toBe("deny");
  });

  it("denies Read of data/agents.db in its own checkout under data/", async () => {
    expect(await decide(read(`${OWN}/data/agents.db`), OWN)).toBe("deny");
  });

  it.each([
    ["Grep with no path", grep({})],
    ["Grep path=agents", grep({ path: "agents" })],
    ["Grep path=docs", grep({ path: "docs" })],
    // agentbus/ holds agentbus/agents/*/evals.
    ["Grep path=<repo>/agentbus", grep({ path: `${REPO}/agentbus` })],
    ["Grep glob=agentbus/**", grep({ glob: "agentbus/**" })],
    ["Glob agentbus/**", tool("Glob", { pattern: "agentbus/**" })],
    ["Grep glob=*.md", grep({ glob: "*.md" })],
    ["Grep glob=!x", grep({ glob: "!x" })],
    ["Grep glob=report.md", grep({ glob: "report.md" })],
    ["Grep glob=agents/**", grep({ glob: "agents/**" })],
    ["Grep path=docs glob=*.md", grep({ path: "docs", glob: "*.md" })],
    ["Glob **/*", tool("Glob", { pattern: "**/*" })],
    // Claude splits a Grep glob on spaces and commas into several patterns.
    ["Grep glob of two patterns", grep({ glob: "src/a.ts *.md" })],
    ["Grep glob with a comma", grep({ glob: "src/a.ts,*.md" })],
  ])("denies %s", async (_name, action) => {
    expect(await decide(action)).toBe("deny");
  });

  it.each([
    "git log -p",
    "git log --patch",
    "git log --output=f",
    "git show abc123",
    "git show HEAD:docs/research/evals/r.md",
    "git show HEAD:agents/builder/evals/c.yaml",
    "git show abc123 -- docs",
    "git show abc123 -- .",
    "git show abc123 -- ':(top)docs'",
    "git show --stat -p abc123",
    "git show :/fix",
    "git show {-p,HEAD}",
    "git grep foo",
    "git grep foo -- .",
    "git grep foo -- agents",
    "git grep -e x -- agentbus",
    "git grep -Ovim foo -- src",
    "git grep --no-index foo -- src",
    "git status",
    "ls",
    "git log --oneline; cat data/agents.db",
    // The shell drops what follows `#`, so this runs `git show abc123`.
    "git show abc123 # --stat",
    "git show abc123 # -- src",
    // The first colon splits rev from path; a later one must not be tried.
    "git show HEAD:docs/research/evals/a:b.md",
  ])("denies `%s`", async (command) => {
    expect(await decide(bash(command))).toBe("deny");
  });
});
