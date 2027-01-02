import { describe, expect, it } from "vitest";
import {
  CLAUDE_DENY,
  claudeArgs,
  claudeDeny,
  claudeEnv,
  claudePrompt,
  claudeSettings,
  claudeSystemPrompt,
  TOKEN_ENV,
} from "../src/adapters/out/claude/args.ts";
import type { AgentSpec } from "../src/core/agent/domain/model/agent-spec.ts";
import { promptFileSections } from "../src/core/agent/domain/model/prompt-files.ts";
import type { Message } from "../src/core/message/domain/model/message.ts";

const spec: AgentSpec = {
  id: "coder",
  name: "Coder",
  route: "claude-code",
  runner: "claude-cli",
  workspace: "/repo",
  canMessage: ["planner"],
  bash: ["ls", "pnpm test"],
  web: false,
  systemPrompt: "You write code.",
  featureContext: "## Memory\n- uses pnpm",
  dir: "/agents/coder",
};

const value = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe("claudeArgs", () => {
  it("runs headless with stream-json, verbose, dontAsk and no settings files", () => {
    const args = claudeArgs({
      spec,
      system: "SYS",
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

  it("tells the agent whether it may use subagents", () => {
    expect(claudeSystemPrompt(spec, "/wt")).toContain(
      "The Agent tool (subagents) is denied.",
    );
    expect(claudeSystemPrompt({ ...spec, subagents: true }, "/wt")).toContain(
      "You may start subagents with the Agent tool.",
    );
    const args = (subagents: boolean) =>
      claudeArgs({
        spec: { ...spec, subagents },
        system: "SYS",
        port: 7777,
        session: null,
      });
    expect(args(true)).toContain("--forward-subagent-text");
    expect(args(false)).not.toContain("--forward-subagent-text");
  });

  it("passes --effort only when the agent sets it", () => {
    const args = (effort?: AgentSpec["effort"]) =>
      claudeArgs({
        spec: { ...spec, ...(effort && { effort }) },
        system: "SYS",
        port: 7777,
        session: null,
      });
    expect(value(args("high"), "--effort")).toBe("high");
    expect(args()).not.toContain("--effort");
  });

  it("passes --fallback-model, comma-separated, only when the agent sets it", () => {
    const args = (fallbackModels?: string[]) =>
      claudeArgs({
        spec: { ...spec, ...(fallbackModels && { fallbackModels }) },
        system: "SYS",
        port: 7777,
        session: null,
      });
    expect(value(args(["claude-opus-5-5", "sonnet"]), "--fallback-model")).toBe(
      "claude-opus-5-5,sonnet",
    );
    expect(args()).not.toContain("--fallback-model");
  });

  it("resumes only when a session is known, and passes the model when set", () => {
    const first = claudeArgs({ spec, system: "SYS", port: 1, session: null });
    expect(first).not.toContain("--resume");
    expect(first).not.toContain("--model");
    const next = claudeArgs({
      spec: { ...spec, model: "sonnet" },
      system: "SYS",
      port: 1,
      session: "abc",
    });
    expect(value(next, "--resume")).toBe("abc");
    expect(value(next, "--model")).toBe("sonnet");
    // A resumed session ignores a new appended prompt (ADR 0029).
    expect(value(first, "--append-system-prompt")).toBe("SYS");
    expect(next).not.toContain("--append-system-prompt");
  });

  it("points the hook at /gate, fail closed, and agentbus at /mcp, with the token by env var", () => {
    const args = claudeArgs({
      spec,
      system: "SYS",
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
    const args = claudeArgs({ spec, system: "SYS", port: 1, session: null });
    expect(args.join(" ")).not.toContain("secret-token");
    const env = claudeEnv({ PATH: "/bin" }, "secret-token");
    expect(env[TOKEN_ENV]).toBe("secret-token");
  });
});

describe("claudePrompt", () => {
  const message = { from: "planner", body: "fix it" } as Message;
  it("is the message alone, or the new instructions first when they changed", () => {
    expect(claudePrompt(message)).toBe("[from planner] fix it");
    const updated = claudePrompt(message, "New rules.");
    expect(updated).toMatch(/^\[runtime\] Your instructions changed/);
    expect(updated).toContain("\n\nNew rules.\n\n");
    expect(updated.endsWith("[from planner] fix it")).toBe(true);
  });

  it("puts the agent's context before the message, inside any new instructions (ADR 0084)", () => {
    expect(claudePrompt(message, undefined, "Build is red.")).toBe(
      "[runtime] Context for this turn:\n\nBuild is red.\n\n[runtime] End of context.\n\n[from planner] fix it",
    );
    const both = claudePrompt(message, "New rules.", "Build is red.");
    expect(both.indexOf("New rules.")).toBeLessThan(
      both.indexOf("Build is red."),
    );
  });
});

describe("claudeEnv", () => {
  it("drops a parent Claude Code session's variables but keeps auth and PATH, and turns background tasks off", () => {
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
      CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      TEST_LOCK_WAIT_SECONDS: "60",
    });
  });

  it("sets TEST_LOCK_WAIT_SECONDS to 60 when the base env leaves it unset (ADR 0214)", () => {
    const base = { PATH: "/bin" };
    expect(claudeEnv(base, "t").TEST_LOCK_WAIT_SECONDS).toBe("60");
    expect(base).toEqual({ PATH: "/bin" });
  });

  it.each(["900", ""])(
    "keeps the base env's own TEST_LOCK_WAIT_SECONDS %j",
    (own) => {
      expect(
        claudeEnv({ TEST_LOCK_WAIT_SECONDS: own }, "t").TEST_LOCK_WAIT_SECONDS,
      ).toBe(own);
    },
  );

  it("turns auto memory off whether the base env leaves it unset or sets it to 0 (ADR 0149)", () => {
    expect(
      claudeEnv({ PATH: "/bin" }, "t").CLAUDE_CODE_DISABLE_AUTO_MEMORY,
    ).toBe("1");
    expect(
      claudeEnv({ PATH: "/bin", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "0" }, "t")
        .CLAUDE_CODE_DISABLE_AUTO_MEMORY,
    ).toBe("1");
  });
});

describe("claudeSettings", () => {
  it("turns auto memory off and keeps the hook and the deny rules (ADR 0149)", () => {
    const settings = claudeSettings(7788, spec) as Record<string, unknown>;
    expect(settings.autoMemoryEnabled).toBe(false);
    expect(settings.permissions).toEqual({ deny: claudeDeny(spec) });
    expect(JSON.stringify(settings.hooks)).toContain(
      "http://127.0.0.1:7788/gate",
    );
  });

  it("turns skill shell execution off for any agent, whatever its spec says", () => {
    const own = { ...spec, disableSkillShellExecution: false };
    for (const settings of [
      claudeSettings(7788, spec),
      claudeSettings(7788),
      claudeSettings(7788, own),
    ]) {
      expect(settings).toMatchObject({ disableSkillShellExecution: true });
    }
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
    expect(text).toContain(
      "So are an unquoted { and a $ outside single quotes (write \\$ or use single quotes), and git options that write a file or run a program.",
    );
    expect(text).toContain("WebSearch and WebFetch are denied.");
    expect(claudeSystemPrompt({ ...spec, web: true }, "/wt")).toContain(
      "WebSearch and WebFetch are allowed.",
    );
  });

  it("says the agentbus notes are the only memory and never to read the human's notes (ADR 0149)", () => {
    expect(claudeSystemPrompt(spec, "/wt")).toContain(
      "Your only memory is the agentbus notes in the Memory section (mcp__agentbus__remember, recall, forget). Never write memory files, and do not read ~/.claude/projects/*/memory/ (the human's private notes).",
    );
  });

  it("gives a toolless agent its prompt, soul and id, and no user file, tools, workspace, team or memory", () => {
    // `judgesEvals` is a feature field, so it is not on the core AgentSpec.
    const judge: AgentSpec & { judgesEvals: boolean } = {
      ...spec,
      id: "eval-judge",
      name: "Verdict Giver",
      kind: "instantiated",
      judgesEvals: true,
      systemPrompt: "You judge the answer.",
      soul: "Be strict and terse.",
      user: "Prefers short verdicts.",
      teamContext: "## Team\nYou are in the zebra squad.",
    };
    const text = claudeSystemPrompt(judge, "/work/tree");
    const own = [
      judge.systemPrompt,
      ...promptFileSections(judge.soul),
      "## Runtime\n",
    ].join("\n\n");

    for (const unsaid of [
      "## Workspace",
      "/work/tree",
      "Bash",
      "pnpm test",
      "agentbus",
      "mcp__",
      "send_message",
      "ask_human",
      "`planner`",
      "zebra squad",
      "## Memory",
      "uses pnpm",
      // The USER.md section tells the agent to use ask_human.
      "Prefers short verdicts.",
    ]) {
      expect(text).not.toContain(unsaid);
    }
    expect(text.startsWith(own)).toBe(true);
    const runtime = text.slice(own.length);
    expect(runtime).toContain("`eval-judge`");
    expect(runtime).toContain("no tools");
    expect(runtime).toMatch(/plain text reply[^.\n]*result of the task/);
    expect(runtime).not.toContain("## ");
  });

  it("renders the incoming message like a native turn", () => {
    const msg = { from: "planner", body: "fix the bug" } as Message;
    expect(claudePrompt(msg)).toBe("[from planner] fix the bug");
  });

  it("drops the git push deny only for agents whose bash lists git push (ADR 0093)", () => {
    expect(claudeDeny({ bash: ["ls"] })).toContain("Bash(git push:*)");
    expect(claudeDeny({ bash: ["ls", "git push"] })).toEqual([
      "Read(**/.env)",
      "Read(**/.env.*)",
    ]);
  });
});
