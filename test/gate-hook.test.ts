import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { TurnRegistry } from "../src/core/app/turns.ts";
import type { LiveEvent } from "../src/core/domain/events.ts";
import { systemClock } from "./clock.ts";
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
  turns = new TurnRegistry(systemIds);
  const bus = new EventBus();
  events = [];
  bus.subscribe((e) => events.push(e));
  app = createApp({
    ids: systemIds,
    clock: systemClock,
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

  /** Makes `hook` speak for a turn a message from `from` started, in thread t2. */
  const turnFrom = (from: string, kind: "tell" | "event") => {
    const message = store.enqueue({
      thread: "t2",
      from,
      to: "coder",
      kind,
      body: "go",
      hops: 0,
    });
    token = turns.open({
      agent: new Agent({ dir: join(root, "agents", "coder") }),
      message,
      workdir: join(root, "worktree"),
    }).token;
  };
  const inWorktree = () => ({ file_path: join(root, "worktree", "a.ts") });

  it("gives a turn a schedule started the usual permissions", async () => {
    turnFrom("schedule:x", "tell");
    const status = await hook("Bash", { command: "git status" });
    expect((await decisionOf(status)).permissionDecision).toBe("allow");
    const edit = await hook("Edit", inWorktree());
    expect((await decisionOf(edit)).permissionDecision).toBe("allow");
    const push = await hook("Bash", { command: "git push" });
    expect(await decisionOf(push)).toMatchObject({
      permissionDecision: "deny",
      permissionDecisionReason: "denied by bash_allowed",
    });
  });

  it("asks for a command and an edit in a turn a source started", async () => {
    turnFrom("source:x", "event");
    await hook("Bash", { command: "git status" });
    await hook("Edit", inWorktree());
    const audits = store
      .log()
      .flatMap((r) =>
        r.type === "audit" ? [[r.entry.decision, r.entry.rule]] : [],
      );
    expect(audits).toEqual([
      ["ask", "tainted_thread/1"],
      ["ask", "tainted_thread/1"],
    ]);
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
