import { describe, expect, it } from "vitest";
import {
  CLAUDE_DENY,
  claudeArgs,
  claudeEnv,
  claudePrompt,
  claudeSystemPrompt,
  TOKEN_ENV,
} from "../src/claude/args.ts";
import type { AgentSpec, Envelope } from "../src/types.ts";

const spec: AgentSpec = {
  id: "coder",
  name: "Coder",
  route: "claude-code",
  workspace: "/repo",
  canMessage: ["planner"],
  bash: ["ls", "pnpm test"],
  systemPrompt: "You write code.",
  memory: "- uses pnpm",
  dir: "/agents/coder",
};

const value = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe("claudeArgs", () => {
  it("runs headless with stream-json, verbose, dontAsk and no settings files", () => {
    const args = claudeArgs({
      spec,
      workdir: "/wt/coder",
      port: 7777,
      session: null,
    });
    expect(args[0]).toBe("-p");
    expect(value(args, "--output-format")).toBe("stream-json");
    expect(args).toContain("--verbose");
    expect(args).toContain("--strict-mcp-config");
    expect(value(args, "--permission-mode")).toBe("dontAsk");
    expect(value(args, "--setting-sources")).toBe("");
    expect(args).not.toContain("--bare");
  });

  it("resumes only when a session is known, and passes the model when set", () => {
    const first = claudeArgs({ spec, workdir: "/wt", port: 1, session: null });
    expect(first).not.toContain("--resume");
    expect(first).not.toContain("--model");
    const next = claudeArgs({
      spec: { ...spec, model: "sonnet" },
      workdir: "/wt",
      port: 1,
      session: "abc",
    });
    expect(value(next, "--resume")).toBe("abc");
    expect(value(next, "--model")).toBe("sonnet");
  });

  it("points the hook at /gate, fail closed, and agentbus at /mcp, with the token by env var", () => {
    const args = claudeArgs({
      spec,
      workdir: "/wt",
      port: 7788,
      session: null,
    });
    const settings = JSON.parse(value(args, "--settings") ?? "");
    const hook = settings.hooks.PreToolUse[0];
    expect(hook.matcher).toBe("*");
    expect(hook.hooks[0]).toEqual({
      type: "http",
      url: "http://127.0.0.1:7788/gate",
      headers: { Authorization: `Bearer \${${TOKEN_ENV}}` },
      allowedEnvVars: [TOKEN_ENV],
      timeout: 30,
      onFailure: "block",
    });
    expect(settings.permissions.deny).toEqual(CLAUDE_DENY);

    const mcp = JSON.parse(value(args, "--mcp-config") ?? "");
    expect(mcp.mcpServers.agentbus).toEqual({
      type: "http",
      url: "http://127.0.0.1:7788/mcp",
      headers: { Authorization: `Bearer \${${TOKEN_ENV}}` },
    });
  });

  it("never puts the token or the prompt on the command line", () => {
    const args = claudeArgs({ spec, workdir: "/wt", port: 1, session: null });
    expect(args.join(" ")).not.toContain("secret-token");
    const env = claudeEnv({ PATH: "/bin" }, "secret-token");
    expect(env[TOKEN_ENV]).toBe("secret-token");
  });
});

describe("claudeEnv", () => {
  it("drops a parent Claude Code session's variables but keeps auth and PATH", () => {
    const env = claudeEnv(
      {
        PATH: "/bin",
        CLAUDECODE: "1",
        CLAUDE_CODE_SESSION_ID: "parent",
        CLAUDE_CODE_OAUTH_TOKEN: "oauth",
        CLAUDE_CONFIG_DIR: "/cfg",
      },
      "t",
    );
    expect(env).toEqual({
      PATH: "/bin",
      CLAUDE_CODE_OAUTH_TOKEN: "oauth",
      CLAUDE_CONFIG_DIR: "/cfg",
      [TOKEN_ENV]: "t",
    });
  });
});

describe("prompts", () => {
  it("appends the workspace rules to the native system prompt", () => {
    const text = claudeSystemPrompt(spec, "/wt/coder");
    expect(text).toContain("You write code.");
    expect(text).toContain("You can send messages to: `planner`");
    expect(text).toContain("- uses pnpm");
    expect(text).toContain("git worktree /wt/coder");
    expect(text).toContain("`ls`, `pnpm test`");
  });

  it("renders the incoming message like a native turn", () => {
    const msg = { from: "planner", body: "fix the bug" } as Envelope;
    expect(claudePrompt(msg)).toBe("[from planner] fix the bug");
  });
});
