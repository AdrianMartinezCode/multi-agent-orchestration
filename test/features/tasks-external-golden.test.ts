// Records how outside callers' task tools (/mcp/external, the stdio bridge)
// and the /api/tasks routes behave today, before they move into the tasks
// feature (phase 8b). GOLDEN_RECORD=1 rewrites
// test/features/tasks-external-golden.json (then run pnpm format); otherwise
// any difference fails.
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, it } from "vitest";
import { createApp } from "../../src/adapters/http/app.ts";
import { runStdioBridge } from "../../src/adapters/mcp/stdio-bridge.ts";
import { systemIds } from "../../src/adapters/system/ids.ts";
import type { GateResult } from "../../src/core/domain/types.ts";
import type { GateInput } from "../../src/ports/gate.ts";
import { systemClock } from "../clock.ts";
import { golden } from "./golden.ts";
import { TasksWorld } from "./tasks-golden-helpers.ts";

const BASE = "http://127.0.0.1:7777";
const SESSION = "sess-golden-1";
const check = golden(join(import.meta.dirname, "tasks-external-golden.json"));

let w: TasksWorld;
beforeEach(() => {
  w = new TasksWorld();
});
afterEach(() => w.cleanup());

function app(extra: object = {}): Hono {
  return createApp({
    ids: systemIds,
    clock: systemClock,
    store: w.auditedStore(),
    agentsDir: w.agentsDir,
    token: "page-token",
    port: 7777,
    ...w.rules,
    gate: w.gate,
    ...extra,
  });
}

async function mcp(hono: Hono, token: string, session?: string) {
  const transport = new StreamableHTTPClientTransport(
    new URL(`${BASE}/mcp/external`),
    {
      requestInit: {
        headers: {
          authorization: `Bearer ${token}`,
          ...(session && { "x-agentbus-session": session }),
        },
      },
      fetch: async (url, init) => hono.request(String(url), init),
    },
  );
  const client = new Client({ name: "golden", version: "0" });
  await client.connect(transport);
  return client;
}

async function bridged(hono: Hono, token: string, session?: string) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await runStdioBridge(
    {
      url: BASE,
      token,
      ...(session && { session }),
      fetch: async (url, init) => hono.request(String(url), init),
    },
    serverSide,
  );
  const client = new Client({ name: "desktop", version: "0" });
  await client.connect(clientSide);
  return client;
}

/** One call: its result (JSON, or the error text), isError, gate and audit rows. */
async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
) {
  const g = w.gateLog.length;
  const au = w.storeAudit.length;
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]?.text ?? "";
  return w.mask({
    isError: res.isError ?? false,
    result: res.isError ? text : JSON.parse(text),
    gate: w.gateLog.slice(g),
    audit: w.storeAudit.slice(au),
  });
}

/** An outside caller `term` and a client for it. */
async function term(hono: Hono, session?: string) {
  const token = w.store.externals.add("term").token;
  return mcp(hono, token, session);
}

describe("outside task tools golden (before phase 8b)", () => {
  it("1. tool lists over HTTP and the stdio bridge", async () => {
    const hono = app();
    const plain = w.store.externals.add("plain").token;
    const granted = w.store.externals.add("granted", {
      canApprove: true,
    }).token;
    check(
      "list.http.ungranted",
      (await (await mcp(hono, plain)).listTools()).tools,
    );
    check(
      "list.http.granted",
      (await (await mcp(hono, granted)).listTools()).tools,
    );
    const bare = await bridged(hono, plain);
    const withSession = await bridged(hono, plain, SESSION);
    check("list.stdio", {
      tools: (await bare.listTools()).tools,
      instructions: bare.getInstructions(),
      sessionTools: (await withSession.listTools()).tools,
      sessionInstructions: withSession.getInstructions(),
    });
    check("list.http.instructions", {
      bare: (await mcp(hono, plain)).getInstructions(),
      session: (await mcp(hono, plain, SESSION)).getInstructions(),
    });
  });

  it("2. list_agents, create_task and list_tasks", async () => {
    const hono = app();
    const c = await term(hono);
    check("list_agents", await call(c, "list_agents"));
    const created = await call(c, "create_task", {
      agent: "single",
      input: "Do one thing",
    });
    const waited = (async () => {
      await new Promise((r) => setTimeout(r, 100));
      const id = w.taskId("Do another thing");
      w.store.tasks.setState(id, "working");
      w.store.tasks.setState(id, "completed", { result: "all done" });
    })();
    const ended = await call(c, "create_task", {
      agent: "single",
      input: "Do another thing",
      wait_seconds: 5,
    });
    await waited;
    check("create_task", {
      created,
      ended,
      badRequest: await call(c, "create_task", { agent: "single" }),
      badWait: await call(c, "create_task", {
        agent: "single",
        input: "x",
        wait_seconds: -1,
      }),
      denied: await call(c, "create_task", { agent: "boss", input: "x" }),
      notFound: await call(c, "create_task", { agent: "nobody", input: "x" }),
    });
    check("list_tasks", {
      default: await call(c, "list_tasks"),
      all: await call(c, "list_tasks", { open_only: false }),
      bad: await call(c, "list_tasks", { open_only: "yes" }),
    });
  });

  it("3. get_task, watch_task, reply_task, cancel_task and an unknown tool", async () => {
    const hono = app();
    const c = await term(hono);
    w.seed("t_e0000001", "single", "external:term");
    w.seed("t_e0000002", "leaf", "single", {
      parent: "t_e0000001",
      state: "input-required",
    });
    w.seed("t_e0000003", "single", "external:term", { state: "completed" });
    w.seed("t_e0000004", "single", "external:term");
    w.seed("t_f0000001", "boss", "human");
    w.seed("t_f0000002", "boss", "human", { state: "input-required" });
    w.store.tasks.setState("t_e0000003", "completed", { result: "ok" });
    check("get_task", {
      ok: await call(c, "get_task", { task_id: "t_e0000001" }),
      waiting: await call(c, "get_task", { task_id: "t_e0000002" }),
      finished: await call(c, "get_task", { task_id: "t_e0000003" }),
      notFound: await call(c, "get_task", { task_id: "t_00000000" }),
      badId: await call(c, "get_task", {}),
    });
    const cursor = w.store.tasks.latestCursor();
    check("watch_task", {
      timesOut: await call(c, "watch_task", {
        task_id: "t_e0000001",
        after_seq: cursor,
        wait_seconds: 0.3,
      }),
      ended: await call(c, "watch_task", {
        task_id: "t_e0000003",
        after_seq: 0,
        wait_seconds: 1,
      }),
      badSeq: await call(c, "watch_task", {
        task_id: "t_e0000001",
        after_seq: "x",
      }),
    });
    check("reply_task", {
      below: await call(c, "reply_task", {
        task_id: "t_e0000002",
        message: "Yes, go on",
      }),
      outside: await call(c, "reply_task", {
        task_id: "t_f0000002",
        message: "Hi",
      }),
      badMessage: await call(c, "reply_task", { task_id: "t_e0000002" }),
    });
    check("cancel_task", {
      below: await call(c, "cancel_task", { task_id: "t_e0000004" }),
      outside: await call(c, "cancel_task", { task_id: "t_f0000001" }),
    });
    check("unknown", await call(c, "no_such_tool"));
  });

  it("4. a session hears its task's question on list_tasks", async () => {
    const hono = app();
    const c = await term(hono, SESSION);
    const made = await call(c, "create_task", {
      agent: "single",
      input: "Ask me something",
    });
    const id = w.taskId("Ask me something");
    w.store.tasks.setState(id, "working");
    w.store.tasks.setState(id, "input-required", { question: "Which one?" });
    check("notices", {
      made,
      listed: await call(c, "list_tasks"),
      again: await call(c, "list_tasks"),
    });
  });

  it("5. /api/tasks routes with the page token", async () => {
    // The rules allow the human anything; a gate that denies once gives 403.
    let deny = false;
    const hono = app({
      taskPollMs: 10,
      gate: async (input: GateInput): Promise<GateResult> => {
        if (!deny) return w.gate(input);
        w.gateLog.push({ term: [], decision: "deny", rule: "test_deny/0" });
        return { decision: "deny", rule: "test_deny/0" };
      },
    });
    const http = async (path: string, init: RequestInit = {}) => {
      const g = w.gateLog.length;
      const au = w.storeAudit.length;
      const res = await hono.request(`${BASE}${path}`, {
        ...init,
        headers: {
          authorization: "Bearer page-token",
          "content-type": "application/json",
        },
      });
      const type = res.headers.get("content-type") ?? "";
      return w.mask({
        status: res.status,
        type,
        body: type.includes("json") ? await res.json() : await res.text(),
        gate: w.gateLog.slice(g),
        audit: w.storeAudit.slice(au),
      });
    };
    const post = (path: string, body: unknown) =>
      http(path, {
        method: "POST",
        body: typeof body === "string" ? body : JSON.stringify(body),
      });
    w.seed("t_a0000001", "boss", "human", { state: "input-required" });
    w.seed("t_a0000002", "leaf", "boss", { parent: "t_a0000001" });
    w.seed("t_a0000003", "boss", "human", { state: "completed" });
    w.store.tasks.setState("t_a0000003", "completed", { result: "fine" });
    check("api.get", {
      list: await http("/api/tasks"),
      limited: await http("/api/tasks?limit=1"),
      badLimit: await http("/api/tasks?limit=0"),
      one: await http("/api/tasks/t_a0000001"),
      child: await http("/api/tasks/t_a0000002"),
      missing: await http("/api/tasks/t_00000000"),
    });
    const created = await post("/api/tasks", {
      agent: "boss",
      input: "Plan it",
    });
    const bad = await post("/api/tasks", { agent: "boss" });
    const notJson = await post("/api/tasks", "nope");
    const toMid = await post("/api/tasks", { agent: "mid", input: "x" });
    deny = true;
    const denied = await post("/api/tasks", { agent: "boss", input: "No" });
    deny = false;
    const missing = await post("/api/tasks", { agent: "nobody", input: "x" });
    check("api.create", { created, bad, notJson, toMid, denied, missing });
    check("api.reply", {
      ok: await post("/api/tasks/t_a0000001/reply", { message: "Go" }),
      bad: await post("/api/tasks/t_a0000001/reply", { message: " " }),
      missing: await post("/api/tasks/t_00000000/reply", { message: "Go" }),
    });
    check("api.cancel", {
      ok: await post("/api/tasks/t_a0000002/cancel", {}),
      missing: await post("/api/tasks/t_00000000/cancel", {}),
    });
    check("api.stream", {
      missing: await http("/api/tasks/t_00000000/stream"),
      finished: await http("/api/tasks/t_a0000003/stream"),
      after: await http("/api/tasks/t_a0000003/stream?after=2"),
    });
  });

  it("6. /api/tasks routes without a token", async () => {
    const hono = app();
    w.seed("t_b0000001", "boss", "human", { state: "input-required" });
    const bare = async (path: string, method = "GET", body?: unknown) => {
      const res = await hono.request(`${BASE}${path}`, {
        method,
        headers: { "content-type": "application/json" },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      return { status: res.status, body: await res.json() };
    };
    check(
      "api.unauthorized",
      w.mask({
        list: await bare("/api/tasks"),
        one: await bare("/api/tasks/t_b0000001"),
        create: await bare("/api/tasks", "POST", { agent: "boss", input: "x" }),
        reply: await bare("/api/tasks/t_b0000001/reply", "POST", {
          message: "x",
        }),
        cancel: await bare("/api/tasks/t_b0000001/cancel", "POST", {}),
        stream: await bare("/api/tasks/t_b0000001/stream"),
        state: w.store.tasks.get("t_b0000001")?.state,
      }),
    );
  });
});
