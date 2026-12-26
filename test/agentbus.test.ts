import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { commitTurn } from "../src/core/app/commit.ts";
import { type OpenTurn, TurnRegistry } from "../src/core/app/turns.ts";
import type { LiveEvent } from "../src/core/domain/events.ts";
import { systemClock } from "./clock.ts";
import { prolog } from "./prolog.ts";

const PORT = 7777;
const BASE = `http://127.0.0.1:${PORT}`;

let root: string;
let store: SqliteStore;
let turns: TurnRegistry;
let bus: EventBus;
let events: LiveEvent[];
let app: Hono;
let turn: OpenTurn;
let agentDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "agentbus-test-"));
  store = new SqliteStore(join(root, "agents.db"));
  agentDir = join(root, "agents", "coder");
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(
    join(agentDir, "agent.md"),
    "---\nroute: claude-code\nworkspace: repo\ncan_message: [planner]\n---\nCode.\n",
  );
  turns = new TurnRegistry(systemIds);
  bus = new EventBus();
  events = [];
  bus.subscribe((e) => events.push(e));
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir: join(root, "agents"),
    token: "page-token",
    port: PORT,
    events: bus,
    turns,
    ...prolog(join(root, "agents")),
  });
  store.enqueue({
    thread: "t1",
    from: "planner",
    to: "coder",
    kind: "tell",
    body: "fix it",
    hops: 2,
  });
  const message = store.claimNext();
  if (!message) throw new Error("no message");
  turn = turns.open({
    agent: new Agent({
      dir: agentDir,
      memoryRoot: join(root, "data", "memory"),
    }),
    message,
    workdir: join(root, "worktree"),
  });
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

/** An MCP client like Claude Code's, talking to the app without a socket. */
async function connect(token = turn.token): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: async (url, init) => app.request(String(url), init),
  });
  const client = new Client({ name: "test", version: "0" });
  await client.connect(transport);
  return client;
}

const textOf = (result: Awaited<ReturnType<Client["callTool"]>>) =>
  (result.content as { type: string; text: string }[])[0]?.text;

const messagesTo = (to: string) =>
  store
    .log()
    .flatMap((r) =>
      r.type === "message" && r.message.to === to ? [r.message] : [],
    );

describe("agentbus MCP endpoint", () => {
  it("lists the messaging and task tools", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      "send_message",
      "create_task",
      "update_task",
      "reply_task",
      "cancel_task",
      "get_task",
      "list_tasks",
      "read_workflow",
      // Feature tools follow the built-in ones (ADR 0132, 0133).
      "remember",
      "recall",
      "forget",
      "give_feedback",
      "ask_human",
      "report_behaviour",
    ]);
    expect(tools[0]?.inputSchema).toMatchObject({ required: ["to", "body"] });
  });

  it("offers and runs the agent's agent.ts tools; a broken file leaves the built-ins (ADR 0082)", async () => {
    writeFileSync(
      join(agentDir, "agent.ts"),
      `export default { tools: [{ name: "lookup", description: "Look up", parameters: { type: "object" }, run: (a, c) => "found " + a.id + " for " + c.agent }] };\n`,
    );
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).at(-1)).toBe("lookup");
    const result = await client.callTool({
      name: "lookup",
      arguments: { id: "7" },
    });
    expect(textOf(result)).toBe("found 7 for coder");
    expect(events.at(-1)).toMatchObject({
      type: "tool_result",
      decision: { decision: "allow", rule: "own_tool/2" },
    });

    writeFileSync(join(agentDir, "agent.ts"), "export default 3;\n");
    const stderr = process.stderr.write;
    process.stderr.write = () => true;
    try {
      const after = await (await connect()).listTools();
      expect(after.tools.map((t) => t.name)).not.toContain("lookup");
    } finally {
      process.stderr.write = stderr;
    }
  });

  it("reports a tool call with the action and args of its audit row", async () => {
    const client = await connect();
    await client.callTool({
      name: "ask_human",
      arguments: { question: "which?" },
    });
    const [row] = store
      .log()
      .flatMap((r) => (r.type === "audit" ? [r.entry] : []));
    expect(row?.action).toBe("ask_human");
    expect(events.find((e) => e.type === "tool_result")).toHaveProperty(
      "audit",
      { action: row?.action, args: row?.args },
    );
  });

  it("holds an allowed send until the turn commits", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "send_message",
      arguments: { to: "planner", body: "done: fixed it" },
    });
    expect(textOf(result)).toBe("sent to planner");
    expect(messagesTo("planner")).toEqual([]);
    expect(events.at(-1)).toMatchObject({
      type: "tool_result",
      agent: "coder",
      decision: { decision: "allow", rule: "can_message/2" },
    });

    const queued = commitTurn(
      store,
      {
        trigger: turn.message,
        agent: "coder",
        output: "Fixed.",
        toolCalls: turn.toolCalls,
        outgoing: turn.outgoing,
      },
      bus,
    );
    turns.close(turn.token);

    expect(messagesTo("planner")).toMatchObject([
      {
        from: "coder",
        thread: "t1",
        hops: 3,
        replyTo: turn.message.id,
        body: "done: fixed it",
        status: "queued",
      },
    ]);
    expect(store.get(turn.message.id)?.status).toBe("done");
    expect(events.at(-1)).toMatchObject({
      type: "message_queued",
      message: { id: queued[0]?.id },
    });
  });

  it("denies a send outside can_message, audits it and never enqueues it", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "send_message",
      arguments: { to: "writer", body: "hi" },
    });
    expect(textOf(result)).toBe("denied by can_message");
    expect(turn.outgoing).toEqual([]);
    const audit = store.log().filter((r) => r.type === "audit");
    expect(audit).toMatchObject([
      {
        entry: {
          agent: "coder",
          action: "send_message",
          decision: "deny",
          rule: "can_message/2",
          messageId: turn.message.id,
        },
      },
    ]);
  });

  it("writes a remembered note, tagged with the message", async () => {
    const client = await connect();
    await client.callTool({
      name: "remember",
      arguments: {
        note: "uses pnpm",
        scope: "role",
        topic: "tooling",
        description: "Tools the repos use",
      },
    });
    const file = join(root, "data", "memory", "coder", "role", "tooling.md");
    expect(readFileSync(file, "utf8")).toContain(
      `- uses pnpm <!-- msg:${turn.message.id} -->`,
    );
  });

  it("reports a malformed call as a tool error", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "send_message",
      arguments: { to: "planner" },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/needs non-empty string arguments/);
  });

  it("drops held sends when the turn closes without commit", async () => {
    const client = await connect();
    await client.callTool({
      name: "send_message",
      arguments: { to: "planner", body: "x" },
    });
    turns.close(turn.token);
    expect(messagesTo("planner")).toEqual([]);
    expect(turns.get(turn.token)).toBeUndefined();
  });

  it("accepts only a live turn token", async () => {
    await expect(connect("page-token")).rejects.toThrow();
    turns.close(turn.token);
    await expect(connect()).rejects.toThrow();
  });
});

describe("POST /gate for agentbus tools", () => {
  it("allows them without recording, since the tool records its own action", async () => {
    const res = await app.request(`${BASE}/gate`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${turn.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        tool_name: "mcp__agentbus__send_message",
        tool_input: { to: "planner", body: "x" },
      }),
    });
    const { hookSpecificOutput } = (await res.json()) as {
      hookSpecificOutput: { permissionDecision: string };
    };
    expect(hookSpecificOutput.permissionDecision).toBe("allow");
    expect(store.log().filter((r) => r.type === "audit")).toEqual([]);
    expect(events).toEqual([]);
  });
});
