import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CAPABILITIES,
  capabilityOutputDir,
  capabilityPrompt,
  capabilityServers,
  capabilityTool,
  parseCapabilities,
} from "../src/adapters/capabilities/registry.ts";
import {
  type CapabilityClient,
  type CapabilityConnector,
  contentText,
  MAX_RESULT_CHARS,
} from "../src/adapters/capabilities/session.ts";
import { claudeArgs, claudeSystemPrompt } from "../src/adapters/claude/args.ts";
import { sdkOptions } from "../src/adapters/claude/sdk-runner.ts";
import { actionTerm } from "../src/adapters/swipl/facts.ts";
import { parseAgentConfig } from "../src/core/app/agent-config.ts";
import type { OpenTurn } from "../src/core/app/turns.ts";
import type { AgentSpec } from "../src/core/domain/types.ts";
import type { StdioServer } from "../src/ports/capabilities.ts";
import { Harness, lastToolResult, text, toolCall } from "./harness.ts";

const fail = (problem: string): never => {
  throw new Error(problem);
};

const browserUse = (options: unknown = null) => ({
  name: "browser",
  options: CAPABILITIES.browser?.parseOptions(options, fail),
});

const claudeSpec: AgentSpec = {
  id: "debugger",
  name: "Debugger",
  route: "claude-code",
  runner: "claude-cli",
  workspace: "/repo",
  canMessage: [],
  bash: [],
  web: false,
  systemPrompt: "You debug.",
  featureContext: "",
  dir: "/project/agents/debugger",
  capabilities: [browserUse()],
};

describe("parseCapabilities", () => {
  it("takes a list of names, with default options", () => {
    expect(parseCapabilities(["browser"], fail)).toEqual([
      {
        name: "browser",
        options: { origins: [], blockedOrigins: [], headless: true },
      },
    ]);
  });

  it("takes a mapping of names to options", () => {
    const [use] = parseCapabilities(
      {
        browser: {
          origins: ["http://localhost:5173"],
          viewport: "1280x720",
          headless: false,
        },
      },
      fail,
    );
    expect(use?.options).toEqual({
      origins: ["http://localhost:5173"],
      blockedOrigins: [],
      headless: false,
      viewport: "1280x720",
    });
  });

  it("rejects unknown capabilities, unknown options and bad values", () => {
    expect(() => parseCapabilities(["telepathy"], fail)).toThrow(
      "unknown capability 'telepathy' (one of browser, devserver)",
    );
    expect(() =>
      parseCapabilities({ browser: { color: "red" } }, fail),
    ).toThrow("browser: unknown option 'color'");
    expect(() =>
      parseCapabilities({ browser: { viewport: "big" } }, fail),
    ).toThrow("'viewport' must look like 1280x720");
    expect(() => parseCapabilities(["browser", "browser"], fail)).toThrow(
      "listed twice",
    );
    expect(() => parseCapabilities("browser", fail)).toThrow(
      "must be a list of capability names or a mapping",
    );
  });

  it("is read by native and Claude agents, not by runner: code", () => {
    const native = parseAgentConfig(
      { model: "m", capabilities: ["browser"] },
      "agent.md",
      parseCapabilities,
    );
    expect(native.capabilities.map((c) => c.name)).toEqual(["browser"]);
    expect(() =>
      parseAgentConfig(
        { runner: "code", capabilities: ["browser"] },
        "agent.md",
        parseCapabilities,
      ),
    ).toThrow(
      /"capabilities" is read by runner native, claude-cli, claude-sdk/,
    );
  });
});

describe("the browser capability", () => {
  const server = (options: unknown, images = true): StdioServer =>
    capabilityServers(
      {
        id: "debugger",
        dir: "/project/agents/debugger",
        capabilities: [browserUse(options)],
      },
      { images },
    )[0]?.server as StdioServer;

  it("runs Playwright MCP with this Node, isolated and headless, writing under data/capabilities", () => {
    const { command, args } = server(null);
    expect(command).toBe(process.execPath);
    expect(args[0]).toMatch(/@playwright[/\\]mcp[/\\]cli\.js$/);
    expect(args).toEqual(
      expect.arrayContaining(["--headless", "--isolated", "--file-paths"]),
    );
    expect(args[args.indexOf("--output-dir") + 1]).toBe(
      "/project/data/capabilities/browser/debugger",
    );
    expect(args).not.toContain("--allowed-origins");
  });

  it("passes origins, viewport and device; leaves images out for native models", () => {
    const { args } = server(
      {
        origins: ["http://localhost:3000", "https://example.com"],
        blocked_origins: ["https://ads.example"],
        viewport: "800x600",
        device: "iPhone 15",
        headless: false,
      },
      false,
    );
    const value = (flag: string) => args[args.indexOf(flag) + 1];
    expect(value("--allowed-origins")).toBe(
      "http://localhost:3000;https://example.com",
    );
    expect(value("--blocked-origins")).toBe("https://ads.example");
    expect(value("--viewport-size")).toBe("800x600");
    expect(value("--device")).toBe("iPhone 15");
    expect(value("--image-responses")).toBe("omit");
    expect(args).not.toContain("--headless");
  });

  it("opens file:// URLs only with file_urls (ADR 0101)", () => {
    expect(server(null).args).not.toContain("--allow-unrestricted-file-access");
    expect(server({ file_urls: false }).args).not.toContain(
      "--allow-unrestricted-file-access",
    );
    expect(server({ file_urls: true }).args).toContain(
      "--allow-unrestricted-file-access",
    );
    expect(() =>
      parseCapabilities({ browser: { file_urls: "yes" } }, fail),
    ).toThrow("'file_urls' must be true or false");
  });

  it("names the capability and tool of an MCP tool, and the URL a navigation reaches", () => {
    expect(capabilityTool("mcp__browser__browser_click")?.tool).toBe(
      "browser_click",
    );
    expect(capabilityTool("mcp__agentbus__send_message")).toBeNull();
    expect(
      actionTerm({
        agent: "debugger",
        action: {
          kind: "tool",
          tool: "mcp__browser__browser_navigate",
          input: { url: "http://localhost:3000" },
        },
      }),
    ).toEqual([
      "tool",
      "mcp__browser__browser_navigate",
      ["capability", "browser", "browser_navigate", "http://localhost:3000"],
    ]);
  });

  it("is in a Claude agent's MCP config and prompt", () => {
    const args = claudeArgs({
      spec: claudeSpec,
      system: "S",
      port: 1,
      session: null,
    });
    const config = JSON.parse(args[args.indexOf("--mcp-config") + 1] as string);
    expect(Object.keys(config.mcpServers)).toEqual(["browser", "agentbus"]);
    expect(config.mcpServers.browser.type).toBe("stdio");
    expect(claudeSystemPrompt(claudeSpec, "/wt")).toContain(
      "## Capabilities\nYou have a headless browser",
    );
    expect(capabilityPrompt({})).toBe("");
  });

  it("is in a Claude SDK agent's mcpServers", () => {
    const options = sdkOptions({
      spec: { ...claudeSpec, runner: "claude-sdk" },
      system: "S",
      session: null,
      port: 1,
      turn: { workdir: "/wt", token: "t" } as OpenTurn,
      hook: async () => ({}),
      abortController: new AbortController(),
      env: {},
    });
    expect(Object.keys(options.mcpServers ?? {})).toEqual([
      "browser",
      "agentbus",
    ]);
  });

  it("gives a toolless agent a plain prompt, no built-in tools and no MCP servers, and an ordinary one the preset and agentbus (ADR 0176)", () => {
    const base = {
      system: "S",
      session: null,
      port: 1,
      turn: { workdir: "/wt", token: "t" } as OpenTurn,
      hook: async () => ({}),
      abortController: new AbortController(),
      env: {},
    };
    const judge = sdkOptions({
      ...base,
      spec: {
        ...claudeSpec,
        id: "eval-judge",
        judgesEvals: true,
        runner: "claude-sdk",
      } as AgentSpec,
    });
    expect(judge.systemPrompt).toBe("S");
    expect(judge.tools).toEqual([]);
    expect(judge.mcpServers).toEqual({});
    const ordinary = sdkOptions({
      ...base,
      spec: { ...claudeSpec, runner: "claude-sdk" },
    });
    expect(ordinary.systemPrompt).toEqual({
      type: "preset",
      preset: "claude_code",
      append: "S",
    });
    expect(ordinary.tools).toBeUndefined();
    expect(Object.keys(ordinary.mcpServers ?? {})).toContain("agentbus");
  });

  it("turns Claude Code's auto memory off for a Claude SDK agent and loads no settings files (ADR 0149)", () => {
    const options = sdkOptions({
      spec: { ...claudeSpec, runner: "claude-sdk" },
      system: "S",
      session: null,
      port: 1,
      turn: { workdir: "/wt", token: "t" } as OpenTurn,
      hook: async () => ({}),
      abortController: new AbortController(),
      env: {},
    });
    expect(options.settingSources).toEqual([]);
    expect(options.settings).toMatchObject({ autoMemoryEnabled: false });
  });

  it("writes under the project's data folder", () => {
    expect(capabilityOutputDir(claudeSpec, "browser")).toBe(
      "/project/data/capabilities/browser/debugger",
    );
  });
});

describe("contentText", () => {
  it("keeps text, leaves images out, marks errors and cuts long results", () => {
    expect(
      contentText([
        { type: "text", text: "hello" },
        { type: "image", mimeType: "image/png", data: "..." },
      ]),
    ).toBe("hello\n[image image/png left out]");
    expect(contentText([{ type: "text", text: "boom" }], true)).toBe(
      "error: boom",
    );
    const long = contentText([
      { type: "text", text: "x".repeat(MAX_RESULT_CHARS + 5) },
    ]);
    expect(long.endsWith("[cut: 5 more characters]")).toBe(true);
  });
});

describe("a native agent with the browser capability", () => {
  let h: Harness;
  beforeEach(() => {
    h = new Harness();
  });
  afterEach(() => h.cleanup());

  /** A fake server with two tools that records what it is asked. */
  function fakeConnector() {
    const calls: { tool: string; args: Record<string, unknown> }[] = [];
    let closed = 0;
    const started: string[] = [];
    const connect: CapabilityConnector = async (name) => {
      started.push(name);
      const client: CapabilityClient = {
        listTools: async () => [
          {
            name: "browser_navigate",
            description: "Open a URL",
            inputSchema: { type: "object" },
          },
          { name: "browser_run_code_unsafe", inputSchema: { type: "object" } },
        ],
        callTool: async (tool, args) => {
          calls.push({ tool, args });
          return `opened ${String(args.url)}`;
        },
        close: async () => {
          closed++;
        },
      };
      return client;
    };
    return { connect, calls, started, closed: () => closed };
  }

  it("offers its tools to the model, calls them through the gate and stops the server after the turn", async () => {
    const fake = fakeConnector();
    const { runner, fake: model } = h.setup(
      {
        planner: [
          [
            toolCall("mcp__browser__browser_navigate", {
              url: "http://localhost:3000",
            }),
            toolCall("mcp__browser__browser_run_code_unsafe", { code: "x" }),
          ],
          [text("done")],
        ],
      },
      { connect: fake.connect },
    );
    const dir = join(h.root, "agents", "planner");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "agent.md"),
      "---\nmodel: planner-model\ncapabilities: [browser]\n---\nYou plan.\n",
    );
    h.fromHuman("planner", "check the page");

    expect(await runner.runOnce()).toBe("worked");

    const first = model("planner").requests[0];
    expect(first?.tools?.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        "send_message",
        "mcp__browser__browser_navigate",
        "mcp__browser__browser_run_code_unsafe",
      ]),
    );
    expect(first?.messages[0]?.content).toContain(
      "You have a headless browser",
    );
    expect(fake.started).toEqual(["browser"]);
    expect(fake.calls).toEqual([
      { tool: "browser_navigate", args: { url: "http://localhost:3000" } },
    ]);
    const second = model("planner").requests[1]?.messages ?? [];
    expect(second.at(-2)?.content).toBe("opened http://localhost:3000");
    expect(lastToolResult(second)).toBe("denied by capability_denied");
    expect(fake.closed()).toBe(1);
  });
});
