import { homedir } from "node:os";
import { describe, expect, it } from "vitest";
import { loadAgents } from "../src/adapters/definitions/agents.ts";
import {
  actionTerm,
  agentFacts,
  decisionFacts,
} from "../src/adapters/swipl/facts.ts";
import type { AgentSpec } from "../src/core/domain/types.ts";
import type { GateInput } from "../src/ports/gate.ts";
import { mem } from "./gate.cases.ts";

const REMEMBER = mem({
  kind: "remember",
  note: "x",
  scope: "role",
  topic: "t",
});

const spec = (over: Partial<AgentSpec> & { id: string }): AgentSpec => ({
  name: over.id,
  route: "provider",
  runner: "native",
  canMessage: [],
  bash: [],
  web: false,
  systemPrompt: "",
  featureContext: "",
  dir: `agents/${over.id}`,
  ...over,
});

const fmt = (facts: { name: string; args: unknown[] }[]) =>
  facts.map((f) =>
    `${f.name}(${f.args.join(", ")})`
      .replaceAll(process.cwd(), "<root>")
      .replaceAll(homedir(), "~"),
  );

describe("agentFacts", () => {
  it("matches two of the real agents", () => {
    const specs = loadAgents("agents")
      .filter((a) => a.id === "researcher" || a.id === "scout")
      .map((a) => a.load());
    expect(fmt(agentFacts(specs))).toMatchInlineSnapshot(`
      [
        "team(dev)",
        "team_member(dev, scout)",
        "agent(researcher)",
        "route(researcher, claude_code)",
        "kind(researcher, instantiated)",
        "accepts_tasks_from(researcher, *)",
        "workspace_root(researcher, <root>/data/sandbox)",
        "web(researcher)",
        "capability(researcher, browser)",
        "subagents(researcher)",
        "named_subagent(researcher, research-worker)",
        "named_subagent(researcher, citation-checker)",
        "own_skill(researcher, research-method)",
        "own_skill(researcher, researcher:research-method)",
        "own_skill(researcher, report-format)",
        "own_skill(researcher, researcher:report-format)",
        "own_skill(researcher, source-quality)",
        "own_skill(researcher, researcher:source-quality)",
        "own_skill(researcher, shared:reporting-behaviour)",
        "agent(scout)",
        "route(scout, claude_code)",
        "kind(scout, instantiated)",
        "accepts_tasks_from(scout, *)",
        "workspace_root(scout, <root>)",
        "workspace_root(scout, ~)",
        "bash_prefix(scout, ls)",
        "bash_prefix(scout, git log)",
        "bash_prefix(scout, git show)",
        "bash_prefix(scout, git grep)",
        "bash_prefix(scout, git blame)",
        "bash_prefix(scout, git ls-files)",
        "bash_prefix(scout, git status)",
        "subagents(scout)",
        "named_subagent(scout, code-explorer)",
        "own_workflow(scout, dev-change)",
        "own_workflow(scout, verify-change)",
        "own_workflow(scout, adaptive-change)",
        "adaptive_workflow(scout, adaptive-change)",
        "own_skill(scout, code-map)",
        "own_skill(scout, scout:code-map)",
        "own_skill(scout, shared:architecture-fit)",
        "own_skill(scout, shared:follow-conventions)",
        "own_skill(scout, shared:reporting-behaviour)",
      ]
    `);
  });

  it("squashes bash prefixes and gives web/1 only for web: true", () => {
    const facts = fmt(
      agentFacts([
        spec({ id: "a", route: "claude-code", bash: ["  git   status "] }),
        spec({ id: "b", web: true }),
      ]),
    );
    expect(facts).toContain("bash_prefix(a, git status)");
    expect(facts).toContain("route(a, claude_code)");
    expect(facts).toContain("web(b)");
    expect(facts).not.toContain("web(a)");
  });

  it("gives subagents/1 only for subagents: true", () => {
    const facts = fmt(
      agentFacts([spec({ id: "a" }), spec({ id: "b", subagents: true })]),
    );
    expect(facts).toContain("subagents(b)");
    expect(facts).not.toContain("subagents(a)");
  });
});

describe("decisionFacts", () => {
  const disk = [
    spec({ id: "planner", canMessage: ["writer"] }),
    spec({ id: "writer", canMessage: ["planner"] }),
  ];

  it("takes the actor's spec from the input and the rest from disk", () => {
    const input: GateInput = {
      agent: "planner",
      action: REMEMBER,
      spec: spec({ id: "planner", canMessage: ["coder"] }),
    };
    const facts = fmt(decisionFacts(input, disk));
    expect(facts).toContain("can_message(planner, coder)");
    expect(facts).not.toContain("can_message(planner, writer)");
    expect(facts).toContain("can_message(writer, planner)");
  });

  it("gives no facts for an actor without a spec", () => {
    const input: GateInput = {
      agent: "planner",
      action: REMEMBER,
    };
    const facts = fmt(decisionFacts(input, disk));
    expect(facts.some((f) => f.includes("(planner"))).toBe(false);
    expect(facts).toContain("agent(writer)");
  });

  it("adds thread_hops/1 and thread_turns/1 when the thread is known", () => {
    const input: GateInput = {
      agent: "planner",
      action: { kind: "turn" },
      thread: { id: "t1", hops: 3, turns: 7 },
    };
    const facts = fmt(decisionFacts(input, disk));
    expect(facts).toContain("thread_hops(3)");
    expect(facts).toContain("thread_turns(7)");
    expect(facts).not.toContain("tainted()");
    const taint = {
      ...input,
      thread: { id: "t1", hops: 0, turns: 0, tainted: true },
    };
    expect(fmt(decisionFacts(taint, disk))).toContain("tainted()");
    expect(actionTerm(input)).toEqual(["turn"]);
  });
});

describe("addressed_team (ADR 0096)", () => {
  const disk = [spec({ id: "lead" })];
  const input: GateInput = {
    agent: "boss",
    action: { kind: "create_task", agent: "lead", input: "x" },
  };

  it("adds addressed_team/1 when the action came in through a team", () => {
    const facts = fmt(decisionFacts({ ...input, team: "dev" }, disk));
    expect(facts).toContain("addressed_team(dev)");
  });

  it("gives no addressed_team fact without a team", () => {
    const facts = fmt(decisionFacts(input, disk));
    expect(facts.some((f) => f.startsWith("addressed_team"))).toBe(false);
  });
});

describe("actionTerm", () => {
  const tool = (
    name: string,
    input: Record<string, unknown>,
    workdir?: string,
  ): GateInput => ({
    agent: "coder",
    action: { kind: "tool", tool: name, input },
    ...(workdir !== undefined && { workdir }),
  });

  it("encodes send, remember and unknown actions", () => {
    expect(
      actionTerm({
        agent: "human",
        action: { kind: "send_message", to: "writer", body: "hi" },
      }),
    ).toEqual(["send", "writer"]);
    expect(actionTerm({ agent: "a", action: REMEMBER })).toEqual([
      "remember",
      "role",
    ]);
    expect(
      actionTerm({
        agent: "a",
        action: mem({ kind: "recall", scope: "project", topic: "t" }),
      }),
    ).toEqual(["recall", "project"]);
    expect(
      actionTerm({
        agent: "a",
        action: mem({ kind: "forget", scope: "role", topic: "t", note: "n" }),
      }),
    ).toEqual(["forget", "role"]);
    expect(
      actionTerm({
        agent: "a",
        action: { kind: "run_bash" } as unknown as GateInput["action"],
      }),
    ).toEqual(["other", "run_bash"]);
  });

  it("resolves edit paths against the worktree", () => {
    expect(
      actionTerm(tool("Edit", { file_path: "../x.ts" }, "/w/coder/")),
    ).toEqual(["tool", "Edit", ["edit", "/w/x.ts", "/w/coder"]]);
    expect(
      actionTerm(tool("NotebookEdit", { notebook_path: "n.ipynb" }, "/w/c")),
    ).toEqual(["tool", "NotebookEdit", ["edit", "/w/c/n.ipynb", "/w/c"]]);
  });

  it("uses none for a missing worktree or path", () => {
    expect(actionTerm(tool("Write", { file_path: "a.ts" }))).toEqual([
      "tool",
      "Write",
      ["edit", "a.ts", "none"],
    ]);
    expect(actionTerm(tool("Edit", {}, "/w/c"))).toEqual([
      "tool",
      "Edit",
      ["edit", "none", "/w/c"],
    ]);
  });

  it("carries Bash raw and squashed, other tools nothing", () => {
    expect(actionTerm(tool("Bash", { command: "  git   status " }))).toEqual([
      "tool",
      "Bash",
      ["bash", "  git   status ", "git status"],
    ]);
    expect(actionTerm(tool("Bash", {}))).toEqual([
      "tool",
      "Bash",
      ["bash", "", ""],
    ]);
    expect(actionTerm(tool("TodoWrite", { todos: [] }))).toEqual([
      "tool",
      "TodoWrite",
      ["none"],
    ]);
  });

  it("carries the path a read tool reads, resolved in the worktree (ADR 0087)", () => {
    const W = "/work/coder";
    expect(actionTerm(tool("Read", { file_path: "/etc" }))).toEqual([
      "tool",
      "Read",
      ["read", "/etc", "none"],
    ]);
    expect(actionTerm(tool("Read", { file_path: "src/a.ts" }, W))).toEqual([
      "tool",
      "Read",
      ["read", "/work/coder/src/a.ts", W],
    ]);
    expect(
      actionTerm(tool("Grep", { pattern: "x", path: "../up" }, W)),
    ).toEqual(["tool", "Grep", ["read", "/work/up", W]]);
    expect(actionTerm(tool("Grep", { pattern: "x" }, W))).toEqual([
      "tool",
      "Grep",
      ["read", W, W],
    ]);
    expect(actionTerm(tool("Glob", { pattern: "/data/**/*.json" }, W))).toEqual(
      ["tool", "Glob", ["read", "/data/**/*.json", W]],
    );
    // A relative pattern or Grep glob is part of the path, under `path` or the worktree.
    expect(actionTerm(tool("Glob", { pattern: "src/**" }, W))).toEqual([
      "tool",
      "Glob",
      ["read", "/work/coder/src/**", W],
    ]);
    expect(
      actionTerm(
        tool("Grep", { pattern: "x", path: "docs/", glob: "*.md" }, W),
      ),
    ).toEqual(["tool", "Grep", ["read", "/work/coder/docs/*.md", W]]);
  });

  it("carries how the task relates to the caller for reply_task (ADR 0090)", () => {
    const reply = (relation?: "own" | "below" | "other"): GateInput => ({
      agent: "a",
      action: { kind: "reply_task", taskId: "t_1", message: "x" },
      ...(relation && { task: { relation } }),
    });
    expect(actionTerm(reply("own"))).toEqual(["reply_task", "own"]);
    expect(actionTerm(reply("below"))).toEqual(["reply_task", "below"]);
    expect(actionTerm(reply("other"))).toEqual(["reply_task", "other"]);
    expect(actionTerm(reply())).toEqual(["reply_task", "other"]);
  });

  it("passes quotes and newlines through unchanged", () => {
    const cmd = "ls'), halt, ('\nrm -rf /";
    expect(actionTerm(tool("Bash", { command: cmd }))).toEqual([
      "tool",
      "Bash",
      ["bash", cmd, "ls'), halt, (' rm -rf /"],
    ]);
  });
});

describe("facts and action term in the engine", () => {
  it("assert as facts and turn into a term with =..", async () => {
    const { PrologEngine } = await import("../src/adapters/swipl/engine.ts");
    const engine = await PrologEngine.start();
    engine.assertFacts(
      agentFacts([spec({ id: "coder", bash: ["git status"], web: true })]),
    );
    expect(engine.once("bash_prefix(coder, P), web(coder)")).toEqual({
      P: "git status",
    });
    const term = actionTerm({
      agent: "coder",
      action: { kind: "tool", tool: "Bash", input: { command: "ls  -a" } },
    });
    expect(
      engine.once(
        "L = [tool, Name, IL], I =.. IL, T = tool(Name, I), T = tool('Bash', bash(_, S))",
        { L: term },
      ),
    ).toMatchObject({ Name: "Bash", S: "ls -a" });
  });
});

describe("shared skill facts (ADR 0127)", () => {
  it("gives the listing agent shared:<name> only, never the bare name", () => {
    const facts = fmt(
      agentFacts([
        {
          id: "lead",
          name: "lead",
          route: "claude-code",
          runner: "claude-sdk",
          canMessage: [],
          bash: [],
          web: false,
          skills: [
            {
              name: "shared:architecture-fit",
              description: "d",
              shared: true,
            },
          ],
        } as never,
      ]),
    );
    expect(facts).toContain("own_skill(lead, shared:architecture-fit)");
    expect(facts).not.toContain("own_skill(lead, architecture-fit)");
    expect(facts).not.toContain(
      "own_skill(lead, lead:shared:architecture-fit)",
    );
  });
});
