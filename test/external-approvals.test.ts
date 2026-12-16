// Granted outside callers decide approvals in their own task trees (ADR 0093).
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { external } from "../src/adapters/cli/commands.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { runStdioBridge } from "../src/adapters/mcp/stdio-bridge.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import type { LiveEvent } from "../src/core/domain/events.ts";
import {
  APPROVAL_TOOL_DEFS,
  callApprovalTool,
} from "../src/features/approvals/adapters/mcp.ts";
import { TASKS_EXTERNAL } from "../src/features/tasks/app/external.ts";
import type { Caller } from "../src/ports/store/task.ts";
import { systemClock } from "./clock.ts";
import { Harness } from "./harness.ts";
import { prolog } from "./prolog.ts";
import { pendingApproval, waitingTask } from "./waits.ts";

let h: Harness;
let bus: EventBus;
let events: LiveEvent[];
beforeEach(() => {
  h = new Harness();
  bus = new EventBus();
  events = [];
  bus.subscribe((e) => events.push(e));
  waitingTask(h.store, "t_a", "external:term");
  waitingTask(h.store, "t_b", "agent-t_a", "t_a");
  waitingTask(h.store, "t_c", "agent-t_b", "t_b");
});
afterEach(() => h.cleanup());

type Listed = { approvals: { id: string; task_id: string; summary: string }[] };

const call = (caller: Caller, name: string, args = {}) =>
  callApprovalTool(
    { store: h.store, events: bus },
    caller,
    name,
    args as Record<string, unknown>,
  );

describe("approval tools", () => {
  it("lists and approves one deep in the caller's tree", () => {
    h.store.externals.add("term", { canApprove: true });
    const a = pendingApproval(h.store, "task:t_c");
    expect(
      (call("external:term", "list_approvals") as Listed).approvals,
    ).toEqual([
      expect.objectContaining({
        id: a.id,
        task_id: "t_c",
        summary: "Bash `git push`",
        args: { command: "git push" },
        rule: "test_ask/0",
      }),
    ]);
    call("external:term", "decide_approval", {
      approval_id: a.id,
      approve: true,
    });
    expect(h.store.approvals.get(a.id)).toMatchObject({
      status: "approved",
      decidedBy: "external:term",
    });
    const [reply] = h.store.threadMessages("task:t_c");
    expect(reply).toMatchObject({ from: "external:term", to: a.agent });
    expect(reply?.body).toContain("Approved by external:term: Bash `git push`");
    expect(events.map((e) => e.type)).toContain("approval_decided");
    expect(h.store.approvals.grantFor(a.agent, a.key)?.id).toBe(a.id);
    expect(h.store.approvals.use(a.id)).toBe(true);
    expect(h.store.approvals.use(a.id)).toBe(false);
  });

  it("says who rejected, with the reason", () => {
    h.store.externals.add("term", { canApprove: true });
    const a = pendingApproval(h.store, "task:t_c");
    call("external:term", "decide_approval", {
      approval_id: a.id,
      approve: false,
      reason: "not asked for",
    });
    expect(h.store.threadMessages("task:t_c")[0]?.body).toContain(
      "Rejected by external:term",
    );
    expect(h.store.approvals.get(a.id)?.reason).toBe("not asked for");
  });

  it("hides and refuses what is outside the caller's trees", () => {
    h.store.externals.add("other", { canApprove: true });
    const a = pendingApproval(h.store, "task:t_c");
    const chat = pendingApproval(h.store, "chat-1");
    expect(call("external:other", "list_approvals")).toEqual({ approvals: [] });
    for (const id of [a.id, chat.id]) {
      expect(() =>
        call("external:other", "decide_approval", {
          approval_id: id,
          approve: true,
        }),
      ).toThrow(`no pending approval ${id} of yours`);
    }
    expect(h.store.approvals.get(a.id)?.status).toBe("pending");
  });

  it("refuses a caller that is not granted, even one above the task in its tree", () => {
    h.store.externals.add("term");
    const a = pendingApproval(h.store, "task:t_c");
    for (const caller of [
      "external:term",
      "agent-t_a",
      "agent-t_b",
    ] as Caller[]) {
      expect(() => call(caller, "list_approvals")).toThrow(
        "may not decide approvals",
      );
      expect(() =>
        call(caller, "decide_approval", { approval_id: a.id, approve: true }),
      ).toThrow("may not decide approvals");
    }
    expect(h.store.approvals.get(a.id)?.status).toBe("pending");
  });

  it("refuses the human, agents and unknown callers", () => {
    for (const caller of ["human", "planner", "external:ghost"] as Caller[]) {
      expect(() => call(caller, "list_approvals")).toThrow(
        "may not decide approvals",
      );
    }
    const names = TASKS_EXTERNAL.tools.map((t) => t.name);
    for (const t of APPROVAL_TOOL_DEFS) expect(names).not.toContain(t.name);
  });

  it("follows the grant on each call, over HTTP and the stdio bridge", async () => {
    h.setup({ planner: [] });
    const agentsDir = join(h.root, "agents");
    const app: Hono = createApp({
      ids: systemIds,
      clock: systemClock,
      store: h.store,
      agentsDir,
      token: "page-token",
      port: 7777,
      events: bus,
      ...prolog(agentsDir),
    });
    const { token } = h.store.externals.add("term");
    const http = async (method: string, params: unknown) => {
      const res = await app.request("http://127.0.0.1:7777/mcp/external", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      return JSON.stringify(await res.json());
    };
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await runStdioBridge(
      {
        url: "http://127.0.0.1:7777",
        token,
        fetch: async (url, init) => app.request(String(url), init),
      },
      serverSide,
    );
    const client = new Client({ name: "desktop", version: "0" });
    await client.connect(clientSide);
    const bridged = async () =>
      JSON.stringify(
        await client.callTool({ name: "list_approvals", arguments: {} }),
      );
    const overHttp = () =>
      http("tools/call", { name: "list_approvals", arguments: {} });

    const listed = (await client.listTools()).tools.map((t) => t.name);
    expect(listed).toContain("decide_approval");
    expect(await http("tools/list", {})).not.toContain("decide_approval");
    expect(await overHttp()).toContain("may not decide approvals");
    expect(
      await http("tools/call", {
        name: "decide_approval",
        arguments: { approval_id: "x", approve: true },
      }),
    ).toContain("may not decide approvals");
    expect(await bridged()).toContain("may not decide approvals");

    h.store.externals.setCanApprove("term", true);
    expect(await http("tools/list", {})).toContain("decide_approval");
    expect(await overHttp()).toContain("approvals");
    expect(await bridged()).not.toContain("may not");

    h.store.externals.setCanApprove("term", false);
    expect(await overHttp()).toContain("may not decide approvals");
  });
});

describe("CLI grant", () => {
  it("adds with the grant, lists it, grants and revokes", () => {
    const lines: string[] = [];
    const ctx = {
      store: h.store,
      agentsDir: join(h.root, "agents"),
      definitions: fsDefinitions(join(h.root, "agents")),
      out: (l: string) => lines.push(l),
    };
    external(ctx, "add", "x", 7777, false, true);
    expect(h.store.externals.get("x")?.canApprove).toBe(true);
    external(ctx, "revoke", "x", 7777);
    expect(h.store.externals.get("x")?.canApprove).toBe(false);
    external(ctx, "grant", "x", 7777);
    expect(h.store.externals.get("x")?.canApprove).toBe(true);
    lines.length = 0;
    external(ctx, "list", undefined, 7777);
    expect(lines[0]).toContain("can approve");
    expect(() => external(ctx, "grant", "nobody", 7777)).toThrow(
      "no external:nobody",
    );
  });

  it("trusts and untrusts relayed answers, per name, without a wildcard (ADR 0146)", () => {
    const lines: string[] = [];
    const ctx = {
      store: h.store,
      agentsDir: join(h.root, "agents"),
      definitions: fsDefinitions(join(h.root, "agents")),
      out: (l: string) => lines.push(l),
    };
    external(ctx, "add", "x", 7777);
    expect(h.store.externals.get("x")?.trustsAnswers).toBe(false);
    external(ctx, "trust-answers", "x", 7777);
    expect(h.store.externals.get("x")?.trustsAnswers).toBe(true);
    lines.length = 0;
    external(ctx, "list", undefined, 7777);
    expect(lines[0]).toContain("trusts answers");
    external(ctx, "untrust-answers", "x", 7777);
    expect(h.store.externals.get("x")?.trustsAnswers).toBe(false);
    lines.length = 0;
    external(ctx, "list", undefined, 7777);
    expect(lines[0]).not.toContain("trusts answers");
    expect(() => external(ctx, "trust-answers", "nobody", 7777)).toThrow(
      "no external:nobody",
    );
    expect(() => external(ctx, "trust-answers", "*", 7777)).toThrow(
      "no external:*",
    );
    expect(h.store.externals.get("x")?.trustsAnswers).toBe(false);
  });
});
