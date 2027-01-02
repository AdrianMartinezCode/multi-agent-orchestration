// The real agents and teams of this repo, copied into a git sandbox and run
// through the stack with a scripted query() (no model): the lead hands its task
// to `architect` over MCP, as a real run does. Used by acceptance-teams.test.ts.

import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { QueryFn } from "../src/adapters/out/claude/claude-sdk.runner.ts";
import { SqliteDatabase } from "../src/adapters/out/sqlite/sqlite-database.ts";
import type { AgentId } from "../src/core/agent/domain/model/agent-id.ts";
import { startStack } from "../src/main/stack.ts";
import { AGENTS, DEFINITIONS, RULES } from "./definitions.ts";
import { addExternal } from "./support/externals.ts";

export type TeamSandbox = {
  port: number;
  store: SqliteDatabase;
  /** The bearer token of `external:term`. */
  externalToken: string;
  /** Each agent's system prompt addition, one per run that started a session. */
  systems: Map<AgentId, string[]>;
  close: () => Promise<void>;
};

const msg = (m: Record<string, unknown>) => m as unknown as SDKMessage;

/**
 * For MCP clients in this process. They share the event loop with the server,
 * so a loop stalled under load past the server's keep-alive timeout (5 s + 1 s)
 * runs neither side's idle timer: the client reuses its idle socket and the
 * server closes it on its next timers phase ("other side closed"). A socket
 * per request leaves nothing idle to reuse.
 */
export const NO_KEEP_ALIVE = { connection: "close" } as const;

/** The lead hands the request to `architect` through the agentbus tools. */
async function askArchitect(options: Options, prompt: string): Promise<string> {
  const server = options.mcpServers?.agentbus;
  if (server?.type !== "http") return "no agentbus server";
  const client = new Client({ name: "fake-lead", version: "0" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(server.url), {
        requestInit: { headers: { ...server.headers, ...NO_KEEP_ALIVE } },
      }),
    );
    const res = await client.callTool({
      name: "create_task",
      arguments: {
        agent: "architect",
        input: `Spec: ${prompt.split("\n\n").slice(1).join("\n\n").trim()}`,
      },
    });
    if (res.isError) {
      throw new Error((res.content as { text: string }[])[0]?.text);
    }
    return "Asked architect.";
  } finally {
    await client.close();
  }
}

export function fakeTeam(systems: Map<AgentId, string[]>): QueryFn {
  const runs = new Map<AgentId, number>();
  return ((params: { prompt: string; options: Options }) => {
    const { prompt, options } = params;
    const agent = basename(options.cwd ?? "").split("@")[0] ?? "";
    const n = (runs.get(agent) ?? 0) + 1;
    runs.set(agent, n);
    const append = (options.systemPrompt as { append?: string } | undefined)
      ?.append;
    if (append !== undefined)
      systems.set(agent, [...(systems.get(agent) ?? []), append]);
    async function* script(): AsyncGenerator<SDKMessage> {
      const session = `fake-${agent}-${n}`;
      yield msg({
        type: "system",
        subtype: "init",
        session_id: session,
        mcp_servers: [{ name: "agentbus", status: "connected" }],
      });
      let text: string;
      let isError = false;
      if (agent === "lead" && prompt.includes("(architect) completed:")) {
        text = `Done. ${prompt.split("completed:")[1]?.trim() ?? ""}`;
      } else if (agent === "lead" && prompt.includes("(architect) failed:")) {
        // Not retried: a failing member would otherwise loop.
        isError = true;
        text = prompt.slice(prompt.indexOf("(architect) failed:"));
      } else if (agent === "lead") {
        try {
          text = await askArchitect(options, prompt);
        } catch (e) {
          isError = true;
          text = e instanceof Error ? e.message : String(e);
        }
      } else if (agent === "architect") {
        text = "SPEC: add the flag.";
      } else {
        text = `ok from ${agent}`;
      }
      yield msg({
        type: "result",
        subtype: isError ? "error_during_execution" : "success",
        is_error: isError,
        ...(isError ? { errors: [text] } : { result: text }),
        session_id: session,
        total_cost_usd: 0,
        duration_ms: 0,
        modelUsage: {},
      });
    }
    return script();
  }) as unknown as QueryFn;
}

function git(cwd: string, ...args: string[]): void {
  execFileSync(
    "git",
    ["-c", "user.name=sandbox", "-c", "user.email=sandbox@localhost", ...args],
    { cwd, stdio: "pipe" },
  );
}

/**
 * Copies agents/ (no memory, no PDFs, no agent.ts: it imports the repo's
 * src/ and shared/, which the sandbox does not hold, and the fake needs no
 * code tools), shared/skills/, teams/, rules/ and the models file into `root`,
 * as a git repo.
 */
export async function startTeamSandbox(root: string): Promise<TeamSandbox> {
  const skip = (src: string) =>
    !src.split(sep).includes("memory") &&
    !src.endsWith(".pdf") &&
    basename(src) !== "agent.ts";
  cpSync(AGENTS, join(root, "agents"), {
    recursive: true,
    filter: skip,
  });
  cpSync(join(DEFINITIONS, "shared/skills"), join(root, "shared", "skills"), {
    recursive: true,
  });
  cpSync(join(DEFINITIONS, "teams"), join(root, "teams"), { recursive: true });
  cpSync(RULES, join(root, "rules"), { recursive: true });
  mkdirSync(join(root, "config"), { recursive: true });
  cpSync(
    join(DEFINITIONS, "config/models.json"),
    join(root, "config", "models.json"),
  );
  writeFileSync(join(root, ".gitignore"), "data/\nagents.db*\n");
  git(root, "init", "-q");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "sandbox");

  const store = new SqliteDatabase(join(root, "agents.db"));
  const { token: externalToken } = addExternal(store.externals, "term");
  const systems = new Map<AgentId, string[]>();
  const stack = await startStack({
    store,
    agentsDir: join(root, "agents"),
    port: 0,
    query: fakeTeam(systems),
    warn: () => {},
  });
  let stopping = false;
  const loop = (async () => {
    while (!stopping) {
      const { turns } = await stack.dispatcher.runUntilIdle({
        parallel: 4,
        pollMs: 50,
      });
      if (turns === 0) await sleep(50);
    }
  })();
  return {
    port: stack.port,
    store,
    externalToken,
    systems,
    close: async () => {
      stopping = true;
      await loop;
      await stack.close();
      store.close();
    },
  };
}
