// Records how approvals (ADR 0037, 0093) behave today, before they move into
// a feature module. GOLDEN_RECORD=1 rewrites test/features/approvals-golden.json
// (then run pnpm format); otherwise any difference fails. Every entry point is
// reached through what stays: runTool, the MCP endpoints, the stdio bridge,
// the CLI's main(), the HTTP app, decideApproval and store.approvals.
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, it } from "vitest";
import { main, usage } from "../../src/adapters/cli/main.ts";
import { FsAgent as Agent } from "../../src/adapters/definitions/agents.ts";
import { createApp } from "../../src/adapters/http/app.ts";
import { runStdioBridge } from "../../src/adapters/mcp/stdio-bridge.ts";
import { EventBus } from "../../src/adapters/memory/event-bus.ts";
import { actionKey } from "../../src/adapters/swipl/facts.ts";
import { systemIds } from "../../src/adapters/system/ids.ts";
import { runTool } from "../../src/core/app/act.ts";
import { decideApproval } from "../../src/core/app/approvals.ts";
import { threadContext } from "../../src/core/app/thread-context.ts";
import { TurnRegistry } from "../../src/core/app/turns.ts";
import type { LiveEvent } from "../../src/core/domain/events.ts";
import type { GateResult } from "../../src/core/domain/types.ts";
import type { GateInput } from "../../src/ports/gate.ts";
import type { Caller } from "../../src/ports/store/task.ts";
import { ASK, GRANTED, World } from "../chain/world.ts";
import { systemClock } from "../clock.ts";
import { prolog } from "../prolog.ts";
import { golden, Masker } from "./golden.ts";

const BASE = "http://127.0.0.1:7777";
const check = golden(join(import.meta.dirname, "approvals-golden.json"));
/** A gate rule on the `tainted/0` fact: ask in a tainted thread. */
const TAINTED: GateResult = { decision: "ask", rule: "tainted/0" };
const SEND = { to: "builder", body: "hi" };
const BASH = { command: "git status" };

let w: World;
let m: Masker;
let bus: EventBus;
/** Events since the last `events.length = 0`. */
let events: LiveEvent[];
/** Generated approval ids, named `<aN>` in the record. */
let aids: string[];

/** Remembers an approval id, so `mask` names it. */
function seen(id: string): string {
  if (!aids.includes(id)) aids.push(id);
  return id;
}

/** Masks paths, times and ids; names triggers `<msgN>` and approvals `<aN>`. */
function mask<T>(value: T): T {
  let text = JSON.stringify(value);
  for (const [, id] of text.matchAll(/\brequest ([0-9a-f]{8})\b/g)) {
    seen(id as string);
  }
  aids.forEach((id, i) => {
    text = text.replaceAll(id, `<a${i}>`);
  });
  text = JSON.stringify(m.mask(JSON.parse(text)));
  w.triggers.forEach((t, i) => {
    text = text.replaceAll(t.id, `<msg${i}>`);
  });
  text = text.replace(/\brequest [0-9a-f]{8}\b/g, "request <req>");
  return JSON.parse(text) as T;
}

beforeEach(() => {
  w = new World();
  m = new Masker(w.root);
  bus = new EventBus();
  events = [];
  bus.subscribe((e) => events.push(e));
  aids = [];
});
afterEach(() => w.cleanup());

const lead = () =>
  new Agent({ dir: join(w.agentsDir, "lead"), memoryRoot: w.memoryRoot });

/** The approval request an `ask` answer names. */
function requestOf(text: string): string {
  const id = /request ([0-9a-f]{8})/.exec(text)?.[1];
  if (!id) throw new Error(`no request in: ${text}`);
  return seen(id);
}

/** A pending approval for `agent`'s Bash `command` in `thread`. */
function pending(thread: string, agent = "writer", command = "git push") {
  const { approval } = w.store.approvals.request({
    agent,
    thread,
    messageId: w.trigger(thread, agent).id,
    action: "tool:Bash",
    args: { command },
    key: `key-${thread}-${command}`,
    rule: "tainted_thread/1",
  });
  return seen(approval.id);
}

/** A task in `task:<id>`, working (or as `states` take it). */
function task(
  id: string,
  by: Caller,
  agent = "writer",
  states = ["working"],
  parent?: string,
) {
  w.store.tasks.create({
    id,
    agent,
    requestedBy: by,
    input: "Draft the docs",
    ...(parent && { parentTaskId: parent, replyThread: `task:${parent}` }),
  });
  for (const s of states) w.store.tasks.setState(id, s as "working");
}

/** The human decides: the approval, the wake message and the events. */
function decide(id: string, approve: boolean, reason?: string) {
  events.length = 0;
  const { approval, message } = decideApproval(
    { store: w.store, events: bus },
    id,
    approve,
    reason,
  );
  return { approval, message, events: [...events] };
}

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(
    [...args, "--db", join(w.root, "agents.db"), "--agents", w.agentsDir],
    { out: (l) => out.push(l), err: (l) => err.push(l) },
  );
  // The usage text is recorded once, byte-exact, in "cli.usage"; here its
  // lines are sorted like the other feature goldens do (ADR 0132).
  const lines = err.map((l) => (l.includes("\n") ? l.split("\n").sort() : l));
  return mask({ code, out, err: lines });
}

function app(extra: object = {}): Hono {
  return createApp({
    ids: systemIds,
    clock: systemClock,
    store: w.store,
    agentsDir: w.agentsDir,
    token: "page-token",
    port: 7777,
    events: bus,
    ...prolog(w.agentsDir),
    ...extra,
  });
}

async function mcp(hono: Hono, path: string, token: string) {
  const transport = new StreamableHTTPClientTransport(
    new URL(`${BASE}${path}`),
    {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: async (url, init) => hono.request(String(url), init),
    },
  );
  const client = new Client({ name: "golden", version: "0" });
  await client.connect(transport);
  return client;
}

/** A client of the stdio bridge, which forwards to the app with `token`. */
async function bridged(hono: Hono, token: string) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await runStdioBridge(
    {
      url: BASE,
      token,
      fetch: async (url, init) => hono.request(String(url), init),
    },
    serverSide,
  );
  const client = new Client({ name: "desktop", version: "0" });
  await client.connect(clientSide);
  return client;
}

/** One outside call's answer: its JSON, or its error text. */
async function callOn(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
) {
  const res = await client.callTool({ name, arguments: args });
  const body = (res.content as { text: string }[])[0]?.text ?? "";
  return mask(res.isError ? { error: body } : JSON.parse(body));
}

function api(hono: Hono) {
  const http = async (path: string, init: RequestInit = {}) => {
    const res = await hono.request(`${BASE}${path}`, {
      ...init,
      headers: {
        authorization: "Bearer page-token",
        "content-type": "application/json",
      },
    });
    return { status: res.status, body: await res.json() };
  };
  const post = (id: string, body: unknown) =>
    http(`/api/approvals/${id}`, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  return { http, post };
}

/** What one call on a path said, and what to record of it. */
type Said = { text: string; record: Record<string, unknown> };
type PathCall = (gate: GateResult) => Promise<Said>;

/** ask → approve → allowed once, grant used → asks again → reject → asks. */
async function flow(path: string, call: PathCall) {
  const asked = await call(ASK);
  const first = requestOf(asked.text);
  check(
    `${path}.ask`,
    mask({ ...asked.record, pending: w.store.approvals.pending() }),
  );

  const approved = decide(first, true);
  const retry = await call(GRANTED);
  const grant = w.store.approvals.get(first);
  const third = await call(GRANTED);
  const second = requestOf(third.text);
  check(
    `${path}.approved-once`,
    mask({
      decided: approved,
      retry: retry.record,
      grant,
      third: third.record,
      newRequest: second !== first,
      pending: w.store.approvals.pending(),
    }),
  );

  const rejected = decide(second, false, "why");
  const next = await call(ASK);
  check(
    `${path}.denied`,
    mask({
      decided: rejected,
      wake: rejected.message.body,
      row: w.store.approvals.get(second),
      next: next.record,
      newRequest: requestOf(next.text) !== second,
      pending: w.store.approvals.pending(),
    }),
  );
}

/** send_message on the native path, the gate answering `gate`. */
function nativeCall(): PathCall {
  return async (gate) => {
    events.length = 0;
    const r = w.context(gate);
    // The native loop gives the gate the thread as the store sees it.
    const ctx = {
      ...r.ctx,
      thread: threadContext(w.store, r.ctx.trigger),
      approvals: { store: w.store, actionKey, events: bus },
    };
    const outcome = await runTool(
      { id: "c1", name: "send_message", args: SEND },
      ctx,
    );
    return {
      text: outcome.content,
      record: {
        gate: gate.rule,
        content: outcome.content,
        decision: outcome.decision,
        gateInputs: r.gateInputs.map((g) => ({
          action: g.action,
          thread: g.thread,
        })),
        audit: r.audit,
        outgoing: r.ctx.outgoing,
        events: [...events],
      },
    };
  };
}

/** send_message over `/mcp` for one open turn of lead's in `thread`. */
async function agentbusCall(thread = "t1"): Promise<PathCall> {
  const audit: Parameters<World["auditedStore"]>[0] = [];
  let result: GateResult = ASK;
  const gateInputs: GateInput[] = [];
  const turns = new TurnRegistry(systemIds);
  const hono = app({
    store: w.auditedStore(audit),
    turns,
    gate: async (input: GateInput) => {
      gateInputs.push(input);
      return result;
    },
  });
  const turn = turns.open({
    agent: lead(),
    message: w.trigger(thread),
    workdir: w.root,
  });
  const client = await mcp(hono, "/mcp", turn.token);
  return async (gate) => {
    result = gate;
    audit.length = 0;
    gateInputs.length = 0;
    events.length = 0;
    const before = turn.outgoing.length;
    const res = await client.callTool({
      name: "send_message",
      arguments: SEND,
    });
    const text = (res.content as { text: string }[])[0]?.text ?? "";
    return {
      text,
      record: {
        gate: gate.rule,
        content: res.content,
        isError: res.isError ?? false,
        gateInputs: gateInputs.map((g) => ({
          action: g.action,
          thread: g.thread,
        })),
        audit: [...audit],
        outgoing: turn.outgoing.slice(before),
        events: events.filter((e) => e.type !== "tool_result"),
      },
    };
  };
}

/** Bash `git status` through the Claude Code hook. */
const hookCall: PathCall = async (gate) => {
  const r = await w.hook(gate, "Bash", BASH);
  return {
    text: r.reply.hookSpecificOutput.permissionDecisionReason,
    record: {
      gate: gate.rule,
      reply: r.reply,
      gateActions: r.gateInputs.map((g) => g.action),
      audit: r.audit,
      effects: r.effects.effects,
      events: r.events,
    },
  };
};

describe("approvals golden (before approvals become a feature module)", () => {
  it("1. ask, approve once and reject on the native path", async () => {
    await flow("native", nativeCall());
  });

  it("2. ask, approve once and reject on the agentbus path", async () => {
    await flow("agentbus", await agentbusCall());
  });

  it("3. ask, approve once and reject through the hook", async () => {
    await flow("hook", hookCall);
  });

  it("4. a tainted thread asks on the native and agentbus paths", async () => {
    const thread = "chat-taint";
    w.store.enqueue({
      thread,
      from: "source:github",
      to: "lead",
      kind: "event",
      body: "An issue was opened",
      hops: 0,
    });
    // A rule on the tainted/0 fact: ask only when the thread is tainted.
    const onTaint = (input: GateInput): GateResult =>
      input.thread?.tainted ? TAINTED : { decision: "allow", rule: "test/0" };
    const got: Record<string, unknown> = {};
    {
      // The native path with a gate that reads the thread.
      events.length = 0;
      const r = w.context(TAINTED, { thread });
      const inputs: GateInput[] = [];
      const ctx = {
        ...r.ctx,
        gate: async (input: GateInput) => {
          inputs.push(input);
          return onTaint(input);
        },
        thread: threadContext(w.store, r.ctx.trigger),
        approvals: { store: w.store, actionKey, events: bus },
      };
      const outcome = await runTool(
        { id: "c1", name: "send_message", args: SEND },
        ctx,
      );
      requestOf(outcome.content);
      got.native = {
        content: outcome.content,
        decision: outcome.decision,
        gateThreads: inputs.map((g) => g.thread),
        audit: r.audit,
        events: [...events],
      };
    }
    {
      const audit: Parameters<World["auditedStore"]>[0] = [];
      const inputs: GateInput[] = [];
      const turns = new TurnRegistry(systemIds);
      const hono = app({
        store: w.auditedStore(audit),
        turns,
        gate: async (input: GateInput) => {
          inputs.push(input);
          return onTaint(input);
        },
      });
      const turn = turns.open({
        agent: lead(),
        message: w.trigger(thread),
        workdir: w.root,
      });
      const client = await mcp(hono, "/mcp", turn.token);
      events.length = 0;
      const res = await client.callTool({
        name: "send_message",
        arguments: { to: "planner", body: "hi" },
      });
      got.agentbus = {
        content: res.content,
        isError: res.isError ?? false,
        gateThreads: inputs.map((g) => g.thread),
        audit,
        events: events.filter((e) => e.type !== "tool_result"),
      };
    }
    got.pending = w.store.approvals.pending();
    check("tainted.ask", mask(got));
  });

  it("5. an outside caller lists and decides over /mcp/external and stdio", async () => {
    const hono = app();
    const term = w.store.externals.add("term", { canApprove: true }).token;
    const plain = w.store.externals.add("plain").token;
    task("t_ext00001", "external:term");
    task("t_ext00002", "writer", "scribe", ["working"], "t_ext00001");
    task("t_oth00001", "external:plain", "builder");
    const own = pending("task:t_ext00001");
    const deep = pending("task:t_ext00002", "scribe", "git push --tags");
    const other = pending("task:t_oth00001", "builder");
    const chat = pending("chat-1", "lead");

    const granted = await mcp(hono, "/mcp/external", term);
    const ungranted = await mcp(hono, "/mcp/external", plain);
    const names = async (c: Client) =>
      (await c.listTools()).tools.map((t) => t.name);
    check("external.toolNames", {
      http: {
        granted: await names(granted),
        ungranted: await names(ungranted),
      },
      stdio: {
        granted: await names(await bridged(hono, term)),
        ungranted: await names(await bridged(hono, plain)),
      },
    });

    check("external.list", {
      granted: await callOn(granted, "list_approvals"),
      ungranted: await callOn(ungranted, "list_approvals"),
      stdio: await callOn(await bridged(hono, term), "list_approvals"),
    });
    check("external.decide", {
      approve: await callOn(granted, "decide_approval", {
        approval_id: own,
        approve: true,
      }),
      reject: await callOn(granted, "decide_approval", {
        approval_id: deep,
        approve: false,
        reason: "not asked for",
      }),
      again: await callOn(granted, "decide_approval", {
        approval_id: own,
        approve: true,
      }),
      otherTree: await callOn(granted, "decide_approval", {
        approval_id: other,
        approve: true,
      }),
      chat: await callOn(granted, "decide_approval", {
        approval_id: chat,
        approve: true,
      }),
      unknown: await callOn(granted, "decide_approval", {
        approval_id: "nope",
        approve: true,
      }),
      ungranted: await callOn(ungranted, "decide_approval", {
        approval_id: other,
        approve: true,
      }),
      stdioUngranted: await callOn(
        await bridged(hono, plain),
        "decide_approval",
        { approval_id: other, approve: true },
      ),
    });
    check("external.badArgs", [
      await callOn(granted, "decide_approval", {}),
      await callOn(granted, "decide_approval", {
        approval_id: 3,
        approve: true,
      }),
      await callOn(granted, "decide_approval", {
        approval_id: other,
        approve: "yes",
      }),
      await callOn(granted, "decide_approval", {
        approval_id: other,
        approve: false,
        reason: 5,
      }),
    ]);
    check(
      "external.rows",
      mask({
        rows: [own, deep, other, chat].map((id) => w.store.approvals.get(id)),
        wakes: ["task:t_ext00001", "task:t_ext00002"].map((t) =>
          w.store.threadMessages(t).filter((x) => x.kind === "reply"),
        ),
        after: await callOn(granted, "list_approvals"),
      }),
    );
  });

  it("6. pnpm cli approvals, approve and reject", async () => {
    check("cli.usage", usage());
    check("cli.approvals.empty", await cli("approvals"));
    const ship = pending("chat-1", "lead", "git push");
    const tag = pending("task:t_lead0001", "lead", "git tag v1");
    pending("chat-2", "writer", "rm -rf dist");
    check("cli.approvals.pending", await cli("approvals"));
    check("cli.approve", await cli("approve", ship));
    check("cli.reject", await cli("reject", tag, "--reason", "why"));
    check("cli.approve.again", await cli("approve", ship));
    check("cli.approve.noId", await cli("approve"));
    check("cli.reject.noId", await cli("reject"));
    check("cli.approve.tooMany", await cli("approve", "a", "b"));
    check("cli.approve.unknown", await cli("approve", "nope"));
    check("cli.approvals.after", await cli("approvals"));
    check(
      "cli.rows",
      mask({
        rows: [ship, tag].map((id) => w.store.approvals.get(id)),
        wakes: ["chat-1", "task:t_lead0001"].map((t) =>
          w.store.threadMessages(t).filter((x) => x.kind === "reply"),
        ),
      }),
    );
  });

  it("7. GET and POST /api/approvals", async () => {
    const { http, post } = api(app());
    check("api.list.empty", await http("/api/approvals"));
    const ship = pending("chat-1", "lead", "git push");
    const tag = pending("task:t_lead0001", "lead", "git tag v1");
    task("t_old00001", "human", "writer", ["working", "canceled"]);
    const old = pending("task:t_old00001");
    check("api.list", mask(await http("/api/approvals")));
    check(
      "api.post.errors",
      mask([
        await post(ship, "not json"),
        await post(ship, { approve: "yes" }),
        await post(ship, { approve: true, reason: 3 }),
        await post(ship, []),
        await post(ship, {}),
        await post("nope", { approve: true }),
      ]),
    );
    events.length = 0;
    check(
      "api.post.ok",
      mask({
        approve: await post(ship, { approve: true }),
        reject: await post(tag, { approve: false, reason: "why" }),
        events: [...events],
      }),
    );
    events.length = 0;
    check(
      "api.post.conflict",
      mask({
        again: await post(ship, { approve: false }),
        stale: await post(old, { approve: true }),
        staleAgain: await post(old, { approve: true }),
        events: [...events],
      }),
    );
    check("api.list.after", mask(await http("/api/approvals")));
    check(
      "api.rows",
      mask({
        dismissed: w.store.approvals.get(old),
        wakes: ["chat-1", "task:t_lead0001", "task:t_old00001"].map((t) =>
          w.store.threadMessages(t).filter((x) => x.kind === "reply"),
        ),
      }),
    );
  });

  it("8. the approval routes need the page token", async () => {
    const hono = app();
    const ship = pending("chat-1", "lead", "git push");
    const bare = async (path: string, init: RequestInit = {}) => {
      const res = await hono.request(`${BASE}${path}`, {
        ...init,
        headers: { "content-type": "application/json" },
      });
      return { status: res.status, body: await res.json() };
    };
    check(
      "api.unauthorized",
      mask({
        list: await bare("/api/approvals"),
        decide: await bare(`/api/approvals/${ship}`, {
          method: "POST",
          body: JSON.stringify({ approve: true }),
        }),
        create: await bare("/api/approvals", {
          method: "POST",
          body: JSON.stringify({ approve: true }),
        }),
        row: w.store.approvals.get(ship)?.status,
      }),
    );
  });

  it("9. cancelling a task dismisses its approval", async () => {
    const hono = app();
    const { post } = api(hono);
    const term = w.store.externals.add("term", { canApprove: true }).token;
    const granted = await mcp(hono, "/mcp/external", term);
    task("t_dis00001", "external:term");
    const gone = pending("task:t_dis00001");
    const live = pending("chat-9", "lead");
    check("dismiss.cancel", await cli("cancel", "task:t_dis00001"));
    check(
      "dismiss.rows",
      mask([
        w.store.approvals.get(gone),
        w.store.approvals.get(live),
        w.store.tasks.get("t_dis00001")?.state,
      ]),
    );
    check("dismiss.decide", {
      external: await callOn(granted, "decide_approval", {
        approval_id: gone,
        approve: true,
      }),
      cli: await cli("approve", gone),
      api: mask(await post(gone, { approve: true })),
    });
    check("dismiss.approvals", await cli("approvals"));

    // A task that ended without a cancel: the first decision dismisses it.
    const ended = ["t_end00001", "t_end00002", "t_end00003"];
    for (const id of ended)
      task(id, "external:term", "writer", ["working", "failed"]);
    const [viaExternal, viaCli, viaApi] = ended.map((id) =>
      pending(`task:${id}`),
    ) as [string, string, string];
    events.length = 0;
    check("dismiss.stale", {
      external: await callOn(granted, "decide_approval", {
        approval_id: viaExternal,
        approve: true,
      }),
      cli: await cli("approve", viaCli),
      api: mask(await post(viaApi, { approve: true })),
      rows: mask(
        [viaExternal, viaCli, viaApi].map((id) => w.store.approvals.get(id)),
      ),
      events: mask([...events]),
    });
  });
});
