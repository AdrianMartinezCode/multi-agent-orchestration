// Records how ask_human and answering questions (ADR 0055, 0093) behave
// today, before they move into src/features/questions/ (feature modules
// phase 4). GOLDEN_RECORD=1 rewrites test/features/questions-golden.json
// (then run pnpm format); otherwise any difference fails. The adapter below
// is the only part later commits may change: it names where each entry point
// lives.
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, it } from "vitest";
import { main } from "../../src/adapters/cli/main.ts";
import { FsAgent as Agent } from "../../src/adapters/definitions/agents.ts";
import { createApp } from "../../src/adapters/http/app.ts";
import { systemIds } from "../../src/adapters/system/ids.ts";
import { type ActContext, runTool } from "../../src/core/app/act.ts";
import { newEffectSink } from "../../src/core/app/chain/run.ts";
import { agentToolSpecs } from "../../src/core/app/tools.ts";
import { type OpenTurn, TurnRegistry } from "../../src/core/app/turns.ts";
import type { GateResult } from "../../src/core/domain/types.ts";
import type { Store } from "../../src/ports/store/store.ts";
import { ALLOW, ASK, DENY, World } from "../chain/world.ts";
import { systemClock } from "../clock.ts";
import { prolog } from "../prolog.ts";
import { golden, Masker } from "./golden.ts";

// --- adapter: where each entry point lives ---------------------------------
/** The questions a native call holds until its turn commits. */
const heldByCall = (ctx: ActContext) => ctx.questions;
/** The questions a Claude Code turn holds until it commits. */
const heldByTurn = (turn: OpenTurn) => turn.questions;
/** The stored questions. */
const questionsOf = (store: Store) => store.questions;
// ---------------------------------------------------------------------------

const BASE = "http://127.0.0.1:7777";
const check = golden(join(import.meta.dirname, "questions-golden.json"));
const PASS: GateResult = { decision: "allow", rule: "agentbus_tool/1" };

let w: World;
let m: Masker;
/** Generated question ids, named `<qN>` in the record. */
let qids: string[];

/** Masks paths, times and ids; names triggers `<msgN>` and questions `<qN>`. */
function mask<T>(value: T): T {
  let text = JSON.stringify(value);
  qids.forEach((id, i) => {
    text = text.replaceAll(id, `<q${i}>`);
  });
  text = JSON.stringify(m.mask(JSON.parse(text)));
  w.triggers.forEach((t, i) => {
    text = text.replaceAll(t.id, `<msg${i}>`);
  });
  text = text
    .replace(/\brequest [0-9a-f]{8}\b/g, "request <req>")
    .replace(/\bquestion [0-9a-f]{8}\b/g, "question <q>");
  return JSON.parse(text) as T;
}

/** Remembers the ids of new held questions, so `mask` names them. */
function seen(held: { id: string }[]): void {
  for (const q of held) if (!qids.includes(q.id)) qids.push(q.id);
}

beforeEach(() => {
  w = new World();
  m = new Masker(w.root);
  qids = [];
});
afterEach(() => w.cleanup());

const lead = () =>
  new Agent({ dir: join(w.agentsDir, "lead"), memoryRoot: w.memoryRoot });

/** A pending question `id` from `agent`, asked by a turn in `thread`. */
function ask(id: string, thread: string, extra: object = {}, agent = "lead") {
  return questionsOf(w.store).add({
    id,
    agent,
    thread,
    messageId: w.trigger(thread, agent).id,
    question: "Ship it?",
    options: ["Approve", "Reject"],
    multiple: false,
    ...extra,
  });
}

/** A task in `task:<id>`, working (or as `states` take it). */
function task(id: string, by: string, agent = "lead", states = ["working"]) {
  w.store.tasks.create({ id, agent, requestedBy: by, input: "Draft the docs" });
  for (const s of states) w.store.tasks.setState(id, s as "working");
}

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(
    [...args, "--db", join(w.root, "agents.db"), "--agents", w.agentsDir],
    { out: (l) => out.push(l), err: (l) => err.push(l) },
  );
  // The usage text's line order changes on purpose when commands move into
  // feature modules (ADR 0132), so a usage error keeps its lines sorted.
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

type Step = [args: Record<string, unknown>, gate: GateResult];
const STEPS: Step[] = [
  [{ question: "Ship it?", options: ["Approve", "Reject"] }, ALLOW],
  [{ question: "Which?", options: [" a ", "b", "c"], multiple: true }, ALLOW],
  [{ question: "Pick", options: ["only"], multiple: true }, ALLOW],
  [{ question: "Any name?", multiple: true }, ALLOW],
  [{ question: "Title?\n\nKeep it short.", multiple: false }, ALLOW],
  [{ question: "Six?", options: ["1", "2", "3", "4", "5", "6"] }, ALLOW],
  [{ question: "Ship it?", options: ["Approve", "Reject"] }, DENY],
  [{ question: "Ship it?" }, ASK],
  [{}, ALLOW],
  [{ question: "   " }, ALLOW],
  [{ question: 42 }, ALLOW],
  [{ question: "Q", options: "a" }, ALLOW],
  [{ question: "Q", options: ["1", "2", "3", "4", "5", "6", "7"] }, ALLOW],
  [{ question: "Q", options: ["a", ""] }, ALLOW],
  [{ question: "Q", options: [1, 2] }, ALLOW],
  [{ question: "Q", options: ["a", " a"] }, ALLOW],
  [{ question: "Q", options: ["a", "b"], multiple: "yes" }, ALLOW],
];

describe("questions golden (before feature modules phase 4)", () => {
  it("1. ask_human on the native path", async () => {
    const got: unknown[] = [];
    for (const [args, gate] of STEPS) {
      const r = w.context(gate);
      const sink = newEffectSink();
      const outcome = await runTool(
        { id: "c1", name: "ask_human", args },
        { ...r.ctx, effects: sink },
      );
      const held = heldByCall(r.ctx);
      seen(held);
      got.push({
        call: { args, gate: gate.rule },
        content: outcome.content,
        decision: outcome.decision,
        gateActions: r.gateInputs.map((g) => g.action),
        audit: r.audit,
        effects: sink.effects,
        held,
      });
    }
    check("native.steps", mask(got));
  });

  it("2. ask_human on the agentbus path", async () => {
    const audit: Parameters<World["auditedStore"]>[0] = [];
    let result: GateResult = ALLOW;
    const gateActions: unknown[] = [];
    const turns = new TurnRegistry(systemIds);
    const hono = app({
      store: w.auditedStore(audit),
      turns,
      gate: async (input: { action: unknown }) => {
        gateActions.push(input.action);
        return result;
      },
    });
    const turn = turns.open({
      agent: lead(),
      message: w.trigger("t1"),
      workdir: w.root,
    });
    const client = await mcp(hono, "/mcp", turn.token);
    const { tools } = await client.listTools();
    check("agentbus.toolNames", tools.map((t) => t.name).sort());
    check(
      "agentbus.askHuman",
      tools.filter((t) => t.name === "ask_human"),
    );
    const got: unknown[] = [];
    for (const [args, gate] of STEPS) {
      result = gate;
      audit.length = 0;
      gateActions.length = 0;
      const before = heldByTurn(turn).length;
      const res = await client.callTool({ name: "ask_human", arguments: args });
      const held = heldByTurn(turn).slice(before);
      seen(held);
      got.push({
        call: { args, gate: gate.rule },
        content: res.content,
        isError: res.isError ?? false,
        gateActions: [...gateActions],
        audit: [...audit],
        held,
      });
    }
    check("agentbus.steps", mask(got));
  });

  it("3. the Claude Code hook and SDK paths", async () => {
    const input = { question: "Ship it?", options: ["Approve", "Reject"] };
    const got: unknown[] = [];
    for (const [gate, path] of [
      [ALLOW, "hook"],
      [PASS, "hook"],
      [DENY, "hook"],
      [ALLOW, "sdk"],
      [PASS, "sdk"],
    ] as const) {
      const r = await w.hook(gate, "mcp__agentbus__ask_human", input, path);
      got.push({
        call: { gate: gate.rule, path },
        reply: r.reply,
        gateActions: r.gateInputs.map((g) => g.action),
        audit: r.audit,
        effects: r.effects.effects,
        events: r.events,
        held: heldByTurn(r.turn),
      });
    }
    check("hook.steps", mask(got));
  });

  it("4. the native tool list", () => {
    const tools = agentToolSpecs(lead().load());
    check("native.toolNames", tools.map((t) => t.name).sort());
    check(
      "native.askHuman",
      tools.filter((t) => t.name === "ask_human"),
    );
  });

  it("5. pnpm cli questions and answer", async () => {
    check("cli.questions.empty", await cli("questions"));
    ask("q_ship", "chat-1");
    ask("q_pick", "chat-2", {
      question: "Which?",
      options: ["a", "b", "c"],
      multiple: true,
    });
    ask("q_free", "chat-3", { question: "Title?\nShort.", options: [] });
    check("cli.questions.pending", await cli("questions"));
    check("cli.answer.option", await cli("answer", "q_ship", "Approve"));
    check("cli.answer.blank", await cli("answer", "q_free", "   "));
    check("cli.answer.free", await cli("answer", "q_free", "Use the blue one"));
    check("cli.answer.notExact", await cli("answer", "q_pick", "b, c"));
    check("cli.answer.again", await cli("answer", "q_ship", "Reject"));
    check("cli.answer.unknown", await cli("answer", "nope", "x"));
    check("cli.answer.noText", await cli("answer", "q_ship"));
    check("cli.answer.noArgs", await cli("answer"));
    check("cli.answer.tooMany", await cli("answer", "q_ship", "a", "b"));
    check("cli.questions.after", await cli("questions"));
    check(
      "cli.rows",
      mask(
        ["q_ship", "q_pick", "q_free"].map((id) =>
          questionsOf(w.store).get(id),
        ),
      ),
    );
    check(
      "cli.replies",
      mask(
        ["chat-1", "chat-2", "chat-3"].map((t) =>
          w.store.threadMessages(t).filter((x) => x.kind === "reply"),
        ),
      ),
    );
  });

  it("6. GET and POST /api/questions", async () => {
    const hono = app();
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
      http(`/api/questions/${id}`, {
        method: "POST",
        body: typeof body === "string" ? body : JSON.stringify(body),
      });
    check("api.list.empty", await http("/api/questions"));
    ask("q_ship", "chat-1");
    ask("q_pick", "chat-2", { options: ["a", "b", "c"], multiple: true });
    task("t_old00001", "human", "lead", ["working", "canceled"]);
    ask("q_old", "task:t_old00001");
    check("api.list", mask(await http("/api/questions")));
    check(
      "api.post.errors",
      mask([
        await post("q_ship", "not json"),
        await post("q_ship", { choices: "Approve" }),
        await post("q_ship", { text: 3 }),
        await post("q_ship", []),
        await post("q_ship", {}),
        await post("q_ship", { choices: ["Maybe"] }),
        await post("q_ship", { choices: ["Approve", "Reject"] }),
        await post("nope", { text: "x" }),
      ]),
    );
    check(
      "api.post.ok",
      mask([
        await post("q_ship", { choices: ["Reject"], text: "not yet" }),
        await post("q_pick", { choices: ["a", "c"] }),
      ]),
    );
    check(
      "api.post.conflict",
      mask([
        await post("q_ship", { text: "again" }),
        await post("q_old", { text: "x" }),
        await post("q_old", { text: "x" }),
      ]),
    );
    check("api.list.after", mask(await http("/api/questions")));
    check(
      "api.replies",
      mask(w.store.threadMessages("chat-1").filter((x) => x.kind === "reply")),
    );
    check("api.oldRow", mask(questionsOf(w.store).get("q_old")));
  });

  it("7. an outside caller: get_task, notices and reply_task", async () => {
    const hono = app();
    const client = await mcp(
      hono,
      "/mcp/external",
      w.store.externals.add("term").token,
    );
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const res = await client.callTool({ name, arguments: args });
      const body = (res.content as { text: string }[])[0]?.text ?? "";
      return mask(res.isError ? { error: body } : JSON.parse(body));
    };
    const id = "t_ext00001";
    task(id, "external:term", "writer");
    check("external.subscribe", await call("subscribe", { target: id }));
    w.store.tasks.setState(id, "input-required", { question: "Which file?" });
    ask("q_ext", `task:${id}`, { question: "Deploy now?" }, "writer");
    check("external.listSubscriptions", await call("list_subscriptions"));
    check("external.readNotices", await call("read_notices"));
    check("external.readNotices.again", await call("read_notices"));
    check("external.getTask", await call("get_task", { task_id: id }));
    check(
      "external.replyTask",
      await call("reply_task", { task_id: id, message: "README.md" }),
    );
    check("external.question", mask(questionsOf(w.store).get("q_ext")));
  });

  it("8. cancelling a task dismisses its question", async () => {
    task("t_dis00001", "human");
    ask("q_dis", "task:t_dis00001");
    ask("q_live", "chat-9");
    check("dismiss.cancel", await cli("cancel", "task:t_dis00001"));
    check(
      "dismiss.rows",
      mask([
        questionsOf(w.store).get("q_dis"),
        questionsOf(w.store).get("q_live"),
        w.store.tasks.get("t_dis00001")?.state,
      ]),
    );
    check("dismiss.answer", await cli("answer", "q_dis", "Approve"));
    check("dismiss.questions", await cli("questions"));
    check("dismiss.cancelAgain", await cli("cancel", "task:t_dis00001"));
  });
});
