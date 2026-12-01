import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Agent } from "../src/agent.ts";
import { EventBus, type LiveEvent } from "../src/events.ts";
import { createApp } from "../src/server/app.ts";
import { ASK_REASON } from "../src/server/gate-route.ts";
import { SqliteStore } from "../src/store.ts";
import { TurnRegistry } from "../src/turns.ts";
import { prolog } from "./prolog.ts";

const PAGE_TOKEN = "page-token";
const PORT = 7777;
const BASE = `http://127.0.0.1:${PORT}`;

let root: string;
let store: SqliteStore;
let turns: TurnRegistry;
let events: LiveEvent[];
let app: Hono;
let token: string;
let messageId: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gate-hook-test-"));
  store = new SqliteStore(join(root, "agents.db"));
  const dir = join(root, "agents", "coder");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "agent.md"),
    "---\nroute: claude-code\nworkspace: repo\ncan_message: [planner]\nbash: [ls, git status]\n---\nCode.\n",
  );
  turns = new TurnRegistry();
  const bus = new EventBus();
  events = [];
  bus.subscribe((e) => events.push(e));
  app = createApp({
    store,
    agentsDir: join(root, "agents"),
    token: PAGE_TOKEN,
    port: PORT,
    events: bus,
    turns,
    ...prolog(join(root, "agents")),
  });
  const message = store.enqueue({
    thread: "t1",
    from: "planner",
    to: "coder",
    kind: "tell",
    body: "fix it",
    hops: 1,
  });
  messageId = message.id;
  token = turns.open({
    agent: new Agent({ dir }),
    message,
    workdir: join(root, "worktree"),
  }).token;
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

/** A request shaped like Claude Code's PreToolUse HTTP hook. */
const hook = (
  tool: string,
  input: Record<string, unknown>,
  headers: Record<string, string> = { authorization: `Bearer ${token}` },
  url = `${BASE}/gate`,
) =>
  app.request(url, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      session_id: "s1",
      hook_event_name: "PreToolUse",
      cwd: "/somewhere",
      permission_mode: "dontAsk",
      tool_name: tool,
      tool_input: input,
      tool_use_id: "toolu_1",
    }),
  });

const decisionOf = async (res: Response) =>
  ((await res.json()) as { hookSpecificOutput: Record<string, string> })
    .hookSpecificOutput;

describe("POST /gate", () => {
  it("allows an allowed tool call with the PreToolUse reply shape", async () => {
    const res = await hook("Bash", { command: "git status" });
    expect(res.status).toBe(200);
    expect(await decisionOf(res)).toEqual({
      hookEventName: "PreToolUse",
      permissionDecision: "allow",
      permissionDecisionReason: "allowed by bash_allowed",
    });
  });

  it("denies with the rule in the reason, audits it and emits an event", async () => {
    const res = await hook("Bash", { command: "git push" });
    expect(await decisionOf(res)).toMatchObject({
      permissionDecision: "deny",
      permissionDecisionReason: "denied by bash_allowed",
    });
    const audit = store.log().filter((r) => r.type === "audit");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      entry: {
        agent: "coder",
        action: "tool:Bash",
        args: { command: "git push" },
        decision: "deny",
        rule: "bash_allowed/2",
        messageId,
      },
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "tool_result",
      agent: "coder",
      call: { id: "toolu_1", name: "Bash", args: { command: "git push" } },
      result: "denied by bash_allowed",
      decision: { decision: "deny", rule: "bash_allowed/2" },
    });
  });

  it("checks edits against the turn's worktree, not the hook's cwd", async () => {
    const inside = await hook("Edit", {
      file_path: join(root, "worktree", "a.ts"),
    });
    expect((await decisionOf(inside)).permissionDecision).toBe("allow");
    const outside = await hook("Edit", { file_path: "/somewhere/a.ts" });
    expect((await decisionOf(outside)).permissionDecision).toBe("deny");
  });

  it("answers a gate ask as a deny until approvals exist", async () => {
    const asking = createApp({
      store,
      agentsDir: join(root, "agents"),
      token: PAGE_TOKEN,
      port: PORT,
      turns,
      ...prolog(join(root, "agents")),
      gate: async () => ({ decision: "ask", rule: "needs_approval/1" }),
    });
    const res = await asking.request(`${BASE}/gate`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ tool_name: "Bash", tool_input: { command: "x" } }),
    });
    expect(await decisionOf(res)).toMatchObject({
      permissionDecision: "deny",
      permissionDecisionReason: ASK_REASON,
    });
  });

  it("accepts only a live turn token", async () => {
    const page = await hook(
      "Read",
      {},
      { authorization: `Bearer ${PAGE_TOKEN}` },
    );
    expect(page.status).toBe(401);
    expect((await hook("Read", {}, {})).status).toBe(401);
    turns.close(token);
    expect((await hook("Read", { file_path: "a" })).status).toBe(401);
    expect(store.log().filter((r) => r.type === "audit")).toEqual([]);
  });

  it("keeps the Host and Origin checks", async () => {
    const auth = { authorization: `Bearer ${token}` };
    expect(
      (await hook("Read", {}, auth, `http://evil.example:${PORT}/gate`)).status,
    ).toBe(403);
    expect(
      (await hook("Read", {}, { ...auth, origin: "http://evil.example" }))
        .status,
    ).toBe(403);
  });

  it("rejects a body that is not a PreToolUse event", async () => {
    const res = await app.request(`${BASE}/gate`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ tool_name: "Bash" }),
    });
    expect(res.status).toBe(400);
  });
});
