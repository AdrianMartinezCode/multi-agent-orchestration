// The `agy` command line, stdin, environment and prompts of one turn
// (docs/plan/antigravity-cli/spec.md, "Design").
import { describe, expect, it } from "vitest";
import {
  antigravityArgs,
  antigravityEnv,
  antigravityInput,
  antigravityPrompt,
  antigravitySettings,
  antigravitySystemPrompt,
} from "../src/adapters/antigravity/args.ts";
import { claudePrompt } from "../src/adapters/claude/args.ts";
import type { AgentSpec, Envelope } from "../src/core/domain/types.ts";

const SPEC: AgentSpec = {
  id: "coder",
  name: "coder",
  route: "antigravity",
  runner: "antigravity-cli",
  model: "gemini-x",
  canMessage: ["planner"],
  bash: ["ls", "git status"],
  web: false,
  systemPrompt: "You write the code.",
  featureContext: "",
  dir: "/agents/coder",
};
const MESSAGE: Envelope = {
  id: "m1",
  thread: "t1",
  from: "planner",
  to: "coder",
  kind: "tell",
  body: "do it",
  hops: 0,
  createdAt: "2026-12-24T00:00:00.000Z",
};
const DIR = "/repo/data/antigravity/wt";

describe("antigravitySettings", () => {
  it("sets the default agent mode and allows only the bus_turn server", () => {
    expect(antigravitySettings()).toStrictEqual({
      agentMode: "",
      permissions: { allow: ["mcp(bus_turn/*)"] },
    });
  });
});

describe("antigravityArgs", () => {
  it.each<[string, Partial<AgentSpec>, string | null, string[]]>([
    ["no effort, new conversation", {}, null, []],
    ["effort", { effort: "high" }, null, ["--effort", "high"]],
    ["a session", {}, "conv-1", ["--conversation", "conv-1"]],
    [
      "effort and a session",
      { effort: "max" },
      "conv-1",
      ["--effort", "max", "--conversation", "conv-1"],
    ],
  ])("builds the exact command line with %s", (_, extra, session, optional) => {
    const spec = { ...SPEC, ...extra };
    expect(antigravityArgs({ spec, dir: DIR, session })).toEqual([
      "--print=",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--model",
      "gemini-x",
      ...optional,
      "--add-dir",
      DIR,
      "--settings",
      JSON.stringify(antigravitySettings()),
    ]);
  });
});

describe("antigravityInput", () => {
  it.each(["hello", 'first\nsecond "quoted"\r\nthird\n'])(
    "writes the prompt %j as one JSON line",
    (prompt) => {
      const input = antigravityInput(prompt);
      expect(input.indexOf("\n")).toBe(input.length - 1);
      expect(JSON.parse(input)).toEqual({
        event: "user",
        message: { content: prompt },
      });
    },
  );
});

describe("antigravityEnv", () => {
  it("adds the turn token to a copy of the base environment", () => {
    const base = { PATH: "/bin", HOME: "/home/x" };
    expect(antigravityEnv(base, "tok")).toEqual({
      PATH: "/bin",
      HOME: "/home/x",
      AGENT_TURN_TOKEN: "tok",
    });
    expect(base).toEqual({ PATH: "/bin", HOME: "/home/x" });
  });
});

describe("antigravitySystemPrompt", () => {
  const prompt = antigravitySystemPrompt(SPEC, "/work/tree");

  it.each([
    ["the agent's own prompt", "You write the code."],
    ["the worktree", "/work/tree"],
    ["the first bash prefix", "`ls`"],
    ["the second bash prefix", "`git status`"],
    [
      "what else Bash denies",
      "So are an unquoted { and a $ outside single quotes (write \\$ or use single quotes), and git options that write a file or run a program.",
    ],
    ["the MCP server", "bus_turn"],
    ["the tool that reaches agentbus", "call_mcp_tool"],
  ])("contains %s", (_, text) => {
    expect(prompt).toContain(text);
  });

  it("says agy's own send_message is denied", () => {
    expect(prompt).toMatch(/send_message[^.\n]*denied/);
  });

  it.each([
    [true, "allowed", "denied"],
    [false, "denied", "allowed"],
  ])("with web %s says search_web is %s", (web, said, unsaid) => {
    const text = antigravitySystemPrompt({ ...SPEC, web }, "/work/tree");
    expect(text).toMatch(new RegExp(`search_web[^.\\n]*${said}`));
    expect(text).not.toMatch(new RegExp(`search_web[^.\\n]*${unsaid}`));
  });
});

describe("antigravityPrompt", () => {
  const system = "SYSTEM PROMPT";

  it.each(["", "today is Thursday"])(
    "renders like claudePrompt without instructions (context %j)",
    (context) => {
      expect(antigravityPrompt(MESSAGE, undefined, context)).toBe(
        claudePrompt(MESSAGE, undefined, context),
      );
    },
  );

  it.each(["", "today is Thursday"])(
    "puts the instructions first in a new conversation (context %j)",
    (context) => {
      const text = antigravityPrompt(
        MESSAGE,
        { system, changed: false },
        context,
      );
      const message = claudePrompt(MESSAGE, undefined, context);
      expect(text.startsWith("[runtime] Your instructions")).toBe(true);
      expect(text).not.toContain("instructions changed");
      const at = text.indexOf(system);
      const end = text.indexOf("[runtime] End of instructions.");
      expect(at).toBeGreaterThan(0);
      expect(end).toBeGreaterThan(at);
      expect(text.indexOf(message)).toBeGreaterThan(end);
      expect(text.endsWith(message)).toBe(true);
    },
  );

  it.each(["", "today is Thursday"])(
    "renders changed instructions like claudePrompt (context %j)",
    (context) => {
      expect(
        antigravityPrompt(MESSAGE, { system, changed: true }, context),
      ).toBe(claudePrompt(MESSAGE, system, context));
    },
  );
});
