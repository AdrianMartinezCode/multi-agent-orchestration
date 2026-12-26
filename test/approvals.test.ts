import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { decideApproval } from "../src/core/app/approvals.ts";
import { TurnRegistry } from "../src/core/app/turns.ts";
import type { LiveEvent } from "../src/core/domain/events.ts";
import { systemClock } from "./clock.ts";
import { Harness, lastToolResult, send, text } from "./harness.ts";
import { prolog, rulesWithFirst } from "./prolog.ts";
import { readUntil } from "./sse-reader.ts";

// One rules folder for this file: `git status` and sends to writer ask.
const RULES = rulesWithFirst(
  "decide_rule(_, tool(_, bash(_, 'git status')), ask, 'test_ask/0') :- !.\n" +
    "decide_rule(_, send(writer), ask, 'test_ask/0') :- !.",
);

let h: Harness;
let events: LiveEvent[];
let bus: EventBus;
beforeEach(() => {
  h = new Harness();
  bus = new EventBus();
  events = [];
  bus.subscribe((e) => events.push(e));
});
afterEach(() => h.cleanup());

const audits = () =>
  h.store.log().flatMap((r) => (r.type === "audit" ? [r.entry] : []));
const queuedTo = (agent: string) =>
  h.store
    .log()
    .flatMap((r) =>
      r.type === "message" &&
      r.message.to === agent &&
      r.message.status === "queued"
        ? [r.message]
        : [],
    );

describe("approvals in native turns", () => {
  it("asks, then a grant lets the same send through once", async () => {
    // planner sends to writer on every message it gets, then stops.
    const { runner, fake } = h.setup(
      {
        planner: (req) =>
          lastToolResult(req.messages) ? [text("ok")] : [send("writer", "hi")],
        writer: [[text("got it")]],
      },
      { rulesDir: RULES, events: bus },
    );
    h.fromHuman("planner", "go");
    await runner.runOnce();

    const [pending] = h.store.approvals.pending();
    expect(pending).toMatchObject({
      agent: "planner",
      action: "send_message",
      args: { to: "writer", body: "hi" },
      rule: "test_ask/0",
      status: "pending",
    });
    expect(lastToolResult(fake("planner").requests[0]?.messages ?? [])).toBe(
      undefined,
    );
    expect(audits().at(-1)).toMatchObject({
      decision: "ask",
      rule: "test_ask/0",
    });
    expect(events.map((e) => e.type)).toContain("approval_requested");
    expect(queuedTo("writer")).toEqual([]);

    const id = pending?.id as string;
    const { message } = decideApproval(
      { store: h.store, events: bus },
      id,
      true,
    );
    expect(message).toMatchObject({
      from: "human",
      to: "planner",
      kind: "reply",
      thread: "t1",
      body: `Approved: send_message to writer (request ${id}). Retry it now.`,
      cause: pending?.messageId,
    });

    await runner.runOnce(); // planner retries
    expect(audits().at(-1)).toMatchObject({
      decision: "allow",
      rule: "approved/0",
    });
    expect(queuedTo("writer")).toHaveLength(1);
    expect(h.store.approvals.get(id)?.status).toBe("used");

    // The grant is used up: the same send asks again.
    h.fromHuman("planner", "again");
    await runner.runOnce(); // writer's turn
    await runner.runOnce(); // planner's
    expect(audits().at(-1)).toMatchObject({ decision: "ask" });
    expect(h.store.approvals.pending()).toHaveLength(1);
  });

  it("tells the agent the request id and to end its turn", async () => {
    const { runner, fake } = h.setup(
      {
        planner: (req) =>
          lastToolResult(req.messages) ? [text("ok")] : [send("writer", "hi")],
      },
      { rulesDir: RULES },
    );
    h.fromHuman("planner", "go");
    await runner.runOnce();
    const id = h.store.approvals.pending()[0]?.id;
    const seen = lastToolResult(
      fake("planner").requests.at(-1)?.messages ?? [],
    );
    expect(seen).toBe(
      `needs approval (request ${id}); end your turn, you will get a message when it is decided`,
    );
  });
});

describe("two tasks that ask for the same action (ADR 0191)", () => {
  /** Two tasks of the planner, each held at its own send to the writer. */
  async function twoAsks() {
    const { runner } = h.setup(
      {
        planner: (req) =>
          lastToolResult(req.messages)
            ? [text("Waiting for approval.")]
            : [
                send(
                  "writer",
                  `from call ${h.store.approvals.pending().length}`,
                ),
              ],
        writer: () => [text("got it")],
      },
      { rulesDir: RULES, events: bus },
    );
    for (const id of ["t_a", "t_b"]) {
      const { thread } = h.store.tasks.create({
        id,
        agent: "planner",
        requestedBy: "human",
        input: "work",
      });
      h.store.enqueue({
        thread,
        from: "human",
        to: "planner",
        kind: "task",
        body: "work",
        hops: 0,
      });
      await runner.runOnce();
    }
    return h.store.approvals.pending();
  }
  const task = (id: string) => h.store.tasks.get(id);
  const queuedIn = (id: string) =>
    h.store
      .threadMessages(`task:${id}`)
      .filter((m) => m.to === "planner" && m.status === "queued")
      .map((m) => m.body);

  it("neither completes while it waits, and the human sees what each one asks", async () => {
    const pending = await twoAsks();
    for (const id of ["t_a", "t_b"]) {
      expect(task(id)?.state).toBe("working");
      expect(task(id)?.result).toBeUndefined();
    }
    expect(pending.map((a) => [a.thread, a.args.body])).toEqual([
      ["task:t_a", "from call 0"],
      ["task:t_b", "from call 1"],
    ]);
    expect(events.filter((e) => e.type === "approval_requested")).toHaveLength(
      2,
    );
  });

  it("each is woken by its own decision, approved or rejected", async () => {
    const [a, b] = await twoAsks();
    decideApproval({ store: h.store }, a?.id as string, true);
    expect(queuedIn("t_a")).toEqual([
      `Approved: send_message to writer (request ${a?.id}). Retry it now.`,
    ]);
    expect(queuedIn("t_b")).toEqual([]);
    expect(h.store.approvals.pending().map((p) => p.id)).toEqual([b?.id]);

    decideApproval({ store: h.store }, b?.id as string, false);
    expect(queuedIn("t_b")).toEqual([
      `Rejected: send_message to writer (request ${b?.id}). Do not retry it.`,
    ]);
  });

  it("cancelling one leaves the other's request waiting", async () => {
    const [, b] = await twoAsks();
    h.store.approvals.dismissThread("task:t_a", "canceled");
    expect(h.store.approvals.pending().map((p) => p.id)).toEqual([b?.id]);
  });
});

describe("approvals through POST /gate", () => {
  let app: Hono;
  let token: string;
  const PORT = 7777;

  beforeEach(() => {
    const dir = join(h.root, "agents", "coder");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "agent.md"),
      "---\nroute: claude-code\nworkspace: repo\nbash: [ls, git status]\n---\nCode.\n",
    );
    const turns = new TurnRegistry(systemIds);
    app = createApp({
      ids: systemIds,
      clock: systemClock,
      store: h.store,
      agentsDir: join(h.root, "agents"),
      token: "page",
      port: PORT,
      events: bus,
      turns,
      ...prolog(join(h.root, "agents"), {
        rulesDir: RULES,
        granted: (a, k) => h.store.approvals.grantFor(a, k) !== null,
      }),
    });
    const message = h.store.enqueue({
      thread: "t9",
      from: "planner",
      to: "coder",
      kind: "tell",
      body: "check",
      hops: 2,
    });
    token = turns.open({
      agent: new Agent({ dir }),
      message,
      workdir: join(h.root, "wt"),
    }).token;
  });

  const bash = async (command: string, description = "") => {
    const res = await app.request(`http://127.0.0.1:${PORT}/gate`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        tool_name: "Bash",
        tool_input: { command, description },
      }),
    });
    return (
      (await res.json()) as { hookSpecificOutput: Record<string, string> }
    ).hookSpecificOutput;
  };
  const api = (path: string, init: RequestInit = {}) =>
    app.request(`http://127.0.0.1:${PORT}${path}`, {
      ...init,
      headers: {
        authorization: "Bearer page",
        "content-type": "application/json",
      },
    });

  it("asks once per action, and an approved retry with other input passes once", async () => {
    const first = await bash("git status", "Show status");
    const [pending] = h.store.approvals.pending();
    expect(first).toMatchObject({
      permissionDecision: "deny",
      permissionDecisionReason: `needs approval (request ${pending?.id}); end your turn, you will get a message when it is decided`,
    });
    await bash("git status", "Again");
    expect(h.store.approvals.pending()).toHaveLength(1);

    const listed = await (await api("/api/approvals")).json();
    expect(listed).toEqual([expect.objectContaining({ id: pending?.id })]);
    const res = await api(`/api/approvals/${pending?.id}`, {
      method: "POST",
      body: JSON.stringify({ approve: true }),
    });
    expect(res.status).toBe(200);
    expect(queuedTo("coder").at(-1)).toMatchObject({
      thread: "t9",
      hops: 2,
      body: `Approved: Bash \`git status\` (request ${pending?.id}). Retry it now.`,
    });

    expect(await bash("git status", "Check the tree")).toMatchObject({
      permissionDecision: "allow",
    });
    expect(audits().at(-1)).toMatchObject({
      action: "tool:Bash",
      decision: "allow",
      rule: "approved/0",
    });
    expect((await bash("git status")).permissionDecision).toBe("deny");
  });

  it("rejecting sends the reason and leaves no grant", async () => {
    await bash("git status");
    const id = h.store.approvals.pending()[0]?.id;
    const res = await api(`/api/approvals/${id}`, {
      method: "POST",
      body: JSON.stringify({ approve: false, reason: "not now" }),
    });
    expect(res.status).toBe(200);
    expect(queuedTo("coder").at(-1)?.body).toBe(
      `Rejected: Bash \`git status\` (request ${id}): not now. Do not retry it.`,
    );
    expect((await bash("git status")).permissionDecision).toBe("deny");
    expect(h.store.approvals.pending()).toHaveLength(1);
    expect(events.map((e) => e.type)).toContain("approval_decided");
  });

  it("answers 404 for an unknown approval, 409 when decided, 400 for a bad body", async () => {
    await bash("git status");
    const id = h.store.approvals.pending()[0]?.id;
    const post = (path: string, body: unknown) =>
      api(path, { method: "POST", body: JSON.stringify(body) });
    expect((await post("/api/approvals/nope", { approve: true })).status).toBe(
      404,
    );
    expect(
      (await post(`/api/approvals/${id}`, { approve: "yes" })).status,
    ).toBe(400);
    expect((await post(`/api/approvals/${id}`, { approve: true })).status).toBe(
      200,
    );
    expect((await post(`/api/approvals/${id}`, { approve: true })).status).toBe(
      409,
    );
  });

  it("a grant never turns a deny into allow", async () => {
    const { gate } = prolog(join(h.root, "agents"), {
      rulesDir: RULES,
      granted: () => true,
    });
    await expect(
      gate({
        agent: "coder",
        action: { kind: "tool", tool: "Bash", input: { command: "lsof" } },
        spec: new Agent({ dir: join(h.root, "agents", "coder") }).load(),
      }),
    ).resolves.toEqual({ decision: "deny", rule: "bash_allowed/2" });
  });
});

describe("approvals on the page API", () => {
  it("streams approval events and shows the agent waiting until decided", async () => {
    const { runner } = h.setup(
      {
        planner: (req) =>
          lastToolResult(req.messages) ? [text("ok")] : [send("writer", "hi")],
      },
      { rulesDir: RULES, events: bus },
    );
    const app = createApp({
      ids: systemIds,
      clock: systemClock,
      store: h.store,
      agentsDir: join(h.root, "agents"),
      token: "page",
      port: 7777,
      events: bus,
      ...prolog(join(h.root, "agents"), { rulesDir: RULES }),
    });
    const call = (path: string, init: RequestInit = {}) =>
      app.request(`http://127.0.0.1:7777${path}`, {
        ...init,
        headers: {
          authorization: "Bearer page",
          "content-type": "application/json",
        },
      });
    const planner = async () =>
      ((await (await call("/api/agents")).json()) as { id: string }[]).find(
        (a) => a.id === "planner",
      );
    const stream = await call("/api/events");
    const reader = (stream.body as ReadableStream<Uint8Array>).getReader();

    h.fromHuman("planner", "go");
    await runner.runOnce();
    const asked = await readUntil(
      reader,
      (m) => m.event === "approval_requested",
    );
    const approval = asked.at(-1)?.data.approval as {
      id: string;
      agent: string;
    };
    expect(approval.agent).toBe("planner");
    expect(await planner()).toMatchObject({ state: "waiting", pending: 1 });

    await call(`/api/approvals/${approval.id}`, {
      method: "POST",
      body: JSON.stringify({ approve: false }),
    });
    const decided = await readUntil(
      reader,
      (m) => m.event === "approval_decided",
    );
    await reader.cancel();
    expect(decided.at(-1)?.data).toMatchObject({
      approval: { id: approval.id, status: "rejected" },
    });
    expect(await planner()).toMatchObject({ state: "idle", pending: 0 });
  });
});
