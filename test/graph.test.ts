import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { threadGraph } from "../src/core/app/queries/graph.ts";
import type { Envelope } from "../src/core/domain/types.ts";
import { systemClock } from "./clock.ts";
import { prolog } from "./prolog.ts";

let n = 0;
/** A message in t1; `cause` is the message whose turn sent it. */
const m = (from: string, to: string, cause?: Envelope): Envelope => {
  n += 1;
  return {
    id: `m${n}`,
    thread: "t1",
    from,
    to,
    kind: "tell",
    body: `${from} to ${to}`,
    hops: 0,
    createdAt: `2026-12-01T10:00:${String(n).padStart(2, "0")}.000Z`,
    ...(cause && { cause: cause.id }),
  };
};

/** human → planner → coder → researcher, with replies back down the chain. */
function chain(): Envelope[] {
  n = 0;
  const h = m("human", "planner");
  const pc = m("planner", "coder", h);
  const cr = m("coder", "researcher", pc);
  const rc = m("researcher", "coder", cr);
  const cp = m("coder", "planner", rc);
  return [h, pc, cr, rc, cp];
}

describe("threadGraph", () => {
  it("gives one subconversation per agent pair and an edge from each opener", () => {
    const g = threadGraph("t1", chain());
    expect(g?.root).toBe("human");
    expect(g?.nodes).toEqual([
      { id: "human", kind: "human" },
      { id: "planner", kind: "agent" },
      { id: "coder", kind: "agent" },
      { id: "researcher", kind: "agent" },
    ]);
    expect(g?.edges).toEqual([
      { from: "human", to: "planner", subconversation: null },
      { from: "planner", to: "coder", subconversation: "coder~planner" },
      { from: "coder", to: "researcher", subconversation: "coder~researcher" },
    ]);
    expect(g?.subconversations).toEqual([
      {
        id: "coder~planner",
        a: "coder",
        b: "planner",
        opener: "planner",
        parent: "human",
        count: 2,
        first: "2026-12-01T10:00:02.000Z",
        last: "2026-12-01T10:00:05.000Z",
      },
      {
        id: "coder~researcher",
        a: "coder",
        b: "researcher",
        opener: "coder",
        parent: "coder~planner",
        count: 2,
        first: "2026-12-01T10:00:03.000Z",
        last: "2026-12-01T10:00:04.000Z",
      },
    ]);
  });

  it("adds an edge, not a node, when a second path reaches an agent", () => {
    const msgs = chain();
    const pr = m("planner", "researcher", msgs[0]);
    const g = threadGraph("t1", [...msgs, pr]);
    expect(g?.nodes).toHaveLength(4);
    expect(g?.edges.at(-1)).toEqual({
      from: "planner",
      to: "researcher",
      subconversation: "planner~researcher",
    });
    expect(g?.subconversations.at(-1)?.parent).toBe("human");
  });

  it("falls back to the latest delivery to the sender for messages without a cause", () => {
    const msgs = chain().map(({ cause: _, ...rest }) => rest);
    const g = threadGraph("t1", msgs);
    expect(g?.subconversations.map((s) => [s.id, s.parent])).toEqual([
      ["coder~planner", "human"],
      ["coder~researcher", "coder~planner"],
    ]);
  });

  it("roots a thread at its outside source; a later human message adds a node", () => {
    n = 0;
    const ev = m("source:ci", "coder");
    const cr = m("coder", "researcher", ev);
    const hm = m("human", "coder");
    const g = threadGraph("t1", [ev, cr, hm]);
    expect(g?.root).toBe("source:ci");
    expect(g?.nodes.map((x) => `${x.id}:${x.kind}`)).toEqual([
      "source:ci:source",
      "coder:agent",
      "researcher:agent",
      "human:human",
    ]);
    expect(g?.subconversations[0]?.parent).toBe("source:ci");
    expect(g?.edges.filter((e) => e.subconversation === null)).toHaveLength(2);
  });

  it("roots a thread at the schedule that started it", () => {
    n = 0;
    const ev = m("schedule:x", "coder");
    const cr = m("coder", "researcher", ev);
    const g = threadGraph("t1", [ev, cr]);
    expect(g?.root).toBe("schedule:x");
    expect(g?.nodes[0]).toEqual({ id: "schedule:x", kind: "source" });
    expect(g?.subconversations[0]?.parent).toBe("schedule:x");
  });

  it("is null for an empty thread", () => {
    expect(threadGraph("t1", [])).toBeNull();
  });
});

describe("thread API", () => {
  const AUTH = { authorization: "Bearer t" };
  let root: string;
  let store: SqliteStore;
  let app: Hono;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "graph-test-"));
    store = new SqliteStore(join(root, "agents.db"));
    app = createApp({
      ids: systemIds,
      clock: systemClock,
      store,
      agentsDir: root,
      token: "t",
      port: 7777,
      ...prolog(root),
    });
    // Enqueued in order, with causes, as turns would commit them.
    const ids = new Map<string, string>();
    for (const msg of chain()) {
      const cause = msg.cause ? ids.get(msg.cause) : undefined;
      const { id, createdAt: _, ...rest } = msg;
      const saved = store.enqueue({ ...rest, ...(cause && { cause }) });
      ids.set(id, saved.id);
    }
    store.enqueue({
      thread: "t2",
      from: "source:ci",
      to: "coder",
      kind: "event",
      body: "CI failed\nlog…",
      hops: 0,
    });
  });
  afterEach(() => {
    store.close();
    rmSync(root, { recursive: true, force: true });
  });

  const get = async (
    path: string,
    headers: Record<string, string> = AUTH,
    host = "127.0.0.1:7777",
  ) => app.request(`http://${host}${path}`, { headers });

  it("lists threads, most recently active first", async () => {
    const res = await get("/api/threads");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      expect.objectContaining({
        id: "t2",
        root: "source:ci",
        title: "CI failed",
        messages: 1,
      }),
      expect.objectContaining({
        id: "t1",
        root: "human",
        title: "human to planner",
        messages: 5,
      }),
    ]);
    expect((await get("/api/threads?limit=0")).status).toBe(400);
  });

  it("returns a thread's graph, built from stored causes", async () => {
    const res = await get("/api/threads/t1/graph");
    const g = (await res.json()) as ReturnType<typeof threadGraph>;
    expect(g?.edges.map((e) => `${e.from}>${e.to}`)).toEqual([
      "human>planner",
      "planner>coder",
      "coder>researcher",
    ]);
    expect(g?.subconversations.map((s) => s.parent)).toEqual([
      "human",
      "coder~planner",
    ]);
    expect((await get("/api/threads/nope/graph")).status).toBe(404);
    expect(g?.subagents).toEqual([]);
  });

  it("lists the subagents the thread's turns used", async () => {
    const toCoder = store.threadMessages("t1").find((m) => m.to === "coder");
    const allow = { decision: "allow" as const, rule: "subagent_allowed/1" };
    store.steps.save(toCoder?.id as string, [
      { kind: "model_call", round: 1 },
      {
        kind: "tool_call",
        id: "a1",
        name: "Agent",
        args: { subagent_type: "Explore" },
        decision: allow,
      },
      { kind: "model_call", round: 1, parent: "a1" },
      {
        kind: "tool_call",
        id: "b1",
        parent: "a1",
        name: "Bash",
        args: { command: "ls" },
      },
      {
        kind: "tool_call",
        id: "b2",
        parent: "a1",
        name: "Grep",
        args: { pattern: "x" },
      },
      {
        kind: "tool_call",
        id: "a2",
        name: "Agent",
        args: { subagent_type: "Explore" },
        decision: allow,
      },
      {
        kind: "tool_call",
        id: "a3",
        name: "Agent",
        args: { subagent_type: "Plan" },
        decision: { decision: "deny", rule: "subagent_allowed/1" },
      },
    ]);
    const g = (await (await get("/api/threads/t1/graph")).json()) as {
      subagents: unknown[];
    };
    // Two Explore subagents in one turn; the denied Plan never ran.
    expect(g.subagents).toEqual([
      { agent: "coder", type: "Explore", turns: 1, calls: 2 },
    ]);
  });

  it("returns a subagent node's runs: prompt, steps and report (ADR 0052)", async () => {
    const toCoder = store.threadMessages("t1").find((m) => m.to === "coder");
    const allow = { decision: "allow" as const, rule: "subagent_allowed/1" };
    store.steps.save(toCoder?.id as string, [
      { kind: "model_call", round: 1 },
      {
        kind: "tool_call",
        id: "a1",
        name: "Agent",
        args: {
          subagent_type: "Explore",
          description: "Look",
          prompt: "Find the bug",
        },
        decision: allow,
      },
      { kind: "model_call", round: 1, parent: "a1", text: "Searching." },
      {
        kind: "tool_call",
        id: "b1",
        parent: "a1",
        name: "Grep",
        args: { pattern: "x" },
      },
      { kind: "model_call", round: 2, parent: "a1", text: "It is in a.ts." },
      {
        kind: "tool_call",
        id: "a2",
        name: "Agent",
        args: { subagent_type: "Plan", prompt: "p" },
        decision: allow,
      },
      { kind: "model_call", round: 2, text: "Done." },
    ]);
    const res = await get("/api/threads/t1/subagents?agent=coder&type=Explore");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      {
        id: "a1",
        messageId: toCoder?.id,
        type: "Explore",
        description: "Look",
        prompt: "Find the bug",
        steps: [
          { kind: "model_call", round: 1, parent: "a1", text: "Searching." },
          {
            kind: "tool_call",
            id: "b1",
            parent: "a1",
            name: "Grep",
            args: { pattern: "x" },
          },
          {
            kind: "model_call",
            round: 2,
            parent: "a1",
            text: "It is in a.ts.",
          },
        ],
        report: "It is in a.ts.",
      },
    ]);
    expect((await get("/api/threads/t1/subagents?agent=coder")).status).toBe(
      400,
    );
    expect(
      (await get("/api/threads/nope/subagents?agent=coder&type=Explore"))
        .status,
    ).toBe(404);
  });

  it("reads only subagent starts and their child steps (slow steps piece 3)", async () => {
    const toCoder = store.threadMessages("t1").find((m) => m.to === "coder");
    const allow = { decision: "allow" as const, rule: "subagent_allowed/1" };
    const unrelated = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        kind: "tool_call" as const,
        id: `u${i}`,
        name: "Bash",
        args: { command: `echo ${i}` },
        decision: allow,
      }));
    store.steps.save(toCoder?.id as string, [
      { kind: "model_call", round: 1 },
      ...unrelated(5),
      {
        kind: "tool_call",
        id: "a1",
        name: "Agent",
        args: { subagent_type: "Explore", prompt: "p" },
        decision: allow,
      },
      { kind: "model_call", round: 1, parent: "a1", text: "Found it." },
      ...unrelated(5),
      {
        kind: "tool_call",
        id: "b1",
        parent: "a1",
        name: "Grep",
        args: { pattern: "x" },
      },
      { kind: "model_call", round: 2, text: "Done." },
    ]);
    const rows = store.steps.subagentSteps(toCoder?.id as string);
    expect(rows).toEqual([
      expect.objectContaining({ kind: "tool_call", id: "a1", name: "Agent" }),
      { kind: "model_call", round: 1, parent: "a1", text: "Found it." },
      expect.objectContaining({ kind: "tool_call", id: "b1", parent: "a1" }),
    ]);
    expect(store.steps.subagentSteps("no-such-message")).toEqual([]);

    const g = (await (await get("/api/threads/t1/graph")).json()) as {
      subagents: unknown[];
    };
    expect(g.subagents).toEqual([
      { agent: "coder", type: "Explore", turns: 1, calls: 1 },
    ]);
    const runs = (await (
      await get("/api/threads/t1/subagents?agent=coder&type=Explore")
    ).json()) as { id: string; steps: unknown[]; report: string }[];
    expect(runs).toHaveLength(1);
    expect(runs[0]?.id).toBe("a1");
    expect(runs[0]?.report).toBe("Found it.");
    expect(runs[0]?.steps).toEqual([
      { kind: "model_call", round: 1, parent: "a1", text: "Found it." },
      expect.objectContaining({ kind: "tool_call", id: "b1" }),
    ]);
  });

  it("returns one conversation's messages, both directions, in order", async () => {
    const res = await get("/api/threads/t1/messages?a=researcher&b=coder");
    const msgs = (await res.json()) as Envelope[];
    expect(msgs.map((x) => `${x.from}>${x.to}`)).toEqual([
      "coder>researcher",
      "researcher>coder",
    ]);
    const all = (await (
      await get("/api/threads/t1/messages")
    ).json()) as Envelope[];
    expect(all).toHaveLength(5);
    expect((await get("/api/threads/t1/messages?a=coder")).status).toBe(400);
    expect((await get("/api/threads/nope/messages")).status).toBe(404);
  });

  it("needs the token and a local Host", async () => {
    expect((await get("/api/threads", {})).status).toBe(401);
    expect(
      (await get("/api/threads/t1/graph", AUTH, "evil.example:7777")).status,
    ).toBe(403);
  });
});
