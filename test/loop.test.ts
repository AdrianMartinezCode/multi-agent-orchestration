import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Agent } from "../src/agent.ts";
import { FakeModel, type FakeScript } from "../src/fake-model.ts";
import { gate } from "../src/gate.ts";
import { NativeRunner, type TurnOutcome } from "../src/loop.ts";
import { SqliteStore, type Store } from "../src/store.ts";
import { MAX_TOOL_ROUNDS } from "../src/turn.ts";
import type { AgentId, ChatMessage } from "../src/types.ts";

let root: string;
let dbPath: string;
let store: SqliteStore;

const { text, toolCall } = FakeModel;
const send = (to: string, body: string) =>
  toolCall("send_message", { to, body });

function writeAgent(
  id: string,
  canMessage: string[],
  prompt = `You are ${id}.`,
) {
  const dir = join(root, "agents", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "agent.md"),
    `---\nmodel: ${id}-model\ncan_message: [${canMessage.join(", ")}]\n---\n${prompt}\n`,
  );
  return dir;
}

/** A runner over planner and writer, each with its own scripted FakeModel. */
function setup(
  scripts: Record<AgentId, FakeScript>,
  opts: { plannerCanMessage?: string[]; store?: Store } = {},
) {
  writeAgent("planner", opts.plannerCanMessage ?? ["writer"]);
  writeAgent("writer", ["planner"]);
  const fakes = new Map(
    Object.entries(scripts).map(([id, s]) => [`${id}-model`, new FakeModel(s)]),
  );
  const agents = new Map(
    ["planner", "writer"].map((id) => [
      id,
      new Agent({ dir: join(root, "agents", id) }),
    ]),
  );
  const outcomes: TurnOutcome[] = [];
  const runner = new NativeRunner({
    store: opts.store ?? store,
    gate,
    agents,
    models: (alias) => {
      const fake = fakes.get(alias);
      if (!fake) throw new Error(`no fake model for ${alias}`);
      return fake;
    },
    onTurn: (o) => outcomes.push(o),
  });
  return {
    runner,
    outcomes,
    fake: (id: AgentId) => fakes.get(`${id}-model`) as FakeModel,
  };
}

const fromHuman = (to: string, body: string) =>
  store.enqueue({
    thread: "t1",
    from: "human",
    to,
    kind: "tell",
    body,
    hops: 0,
  });

const lastToolResult = (messages: ChatMessage[]) => {
  const last = messages.at(-1);
  return last?.role === "tool" ? last.content : undefined;
};

/** Makes the next `saveTurn` throw, simulating a crash before the turn commits. */
function crashOnNextCommit(s: SqliteStore): Store {
  let armed = true;
  return new Proxy(s, {
    get(target, prop, receiver) {
      if (prop === "saveTurn" && armed) {
        return () => {
          armed = false;
          throw new Error("crash before commit");
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "loop-test-"));
  dbPath = join(root, "agents.db");
  store = new SqliteStore(dbPath);
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

describe("NativeRunner", () => {
  it("turns a send_message call into a queued message in the same thread", async () => {
    const { runner } = setup({
      planner: [[send("writer", "draft a haiku")], [text("ok")]],
    });
    const trigger = fromHuman("planner", "write a haiku");

    expect(await runner.runOnce()).toBe("worked");

    expect(store.get(trigger.id)?.status).toBe("done");
    const out = store.claimNext("writer");
    expect(out).toMatchObject({
      thread: "t1",
      from: "planner",
      to: "writer",
      body: "draft a haiku",
      hops: 1,
      replyTo: trigger.id,
    });
  });

  it("runs planner → writer → planner until idle and logs the chain", async () => {
    const { runner } = setup({
      planner: [
        [send("writer", "draft a haiku")],
        [text("delegated")],
        [text("Final: queues wait")],
      ],
      writer: [[send("planner", "queues wait in line")], [text("sent")]],
    });
    fromHuman("planner", "write a haiku");

    expect(await runner.runUntilIdle()).toEqual({ turns: 3, stopped: "idle" });

    const rows = store.log();
    const messages = rows.flatMap((r) =>
      r.type === "message" ? [r.message] : [],
    );
    expect(messages.map((m) => `${m.from}→${m.to}`)).toEqual([
      "human→planner",
      "planner→writer",
      "writer→planner",
    ]);
    expect(messages.every((m) => m.status === "done")).toBe(true);
    const turns = rows.flatMap((r) => (r.type === "turn" ? [r.turn] : []));
    expect(turns.at(-1)).toMatchObject({
      agent: "planner",
      outputText: "Final: queues wait",
    });
  });

  it("gives the agent its thread history and the trigger", async () => {
    const { runner, fake } = setup({
      planner: [[send("writer", "draft")], [text("ok")], [text("done")]],
      writer: [[send("planner", "the draft")], [text("ok")]],
    });
    fromHuman("planner", "write a haiku");
    await runner.runUntilIdle();

    const lastCall = fake("planner").requests[2]?.messages ?? [];
    expect(lastCall[0]?.role).toBe("system");
    expect(lastCall[0]?.content).toContain("You are agent `planner`");
    expect(lastCall[0]?.content).toContain("send messages to: `writer`");
    expect(lastCall.slice(1)).toEqual([
      { role: "user", content: "[from human] write a haiku" },
      { role: "assistant", content: "[to writer] draft" },
      { role: "user", content: "[from writer] the draft" },
    ]);
  });

  it("denies a send missing from can_message, audits it and tells the model", async () => {
    const { runner, fake } = setup(
      { planner: [[send("writer", "draft")], [text("could not delegate")]] },
      { plannerCanMessage: [] },
    );
    const trigger = fromHuman("planner", "write a haiku");
    await runner.runUntilIdle();

    expect(store.claimNext("writer")).toBeNull();
    const audit = store.log().find((r) => r.type === "audit");
    expect(audit).toMatchObject({
      entry: {
        agent: "planner",
        action: "send_message",
        args: { to: "writer", body: "draft" },
        decision: "deny",
        rule: "can_message/2",
        messageId: trigger.id,
      },
    });
    expect(lastToolResult(fake("planner").requests[1]?.messages ?? [])).toBe(
      "denied by can_message",
    );
  });

  it("replays a turn that crashed before commit without duplicating its message", async () => {
    const { runner, outcomes } = setup(
      {
        planner: [
          [send("writer", "draft")],
          [text("ok")],
          [send("writer", "draft")],
          [text("ok")],
        ],
      },
      { store: crashOnNextCommit(store) },
    );
    const trigger = fromHuman("planner", "go");

    await runner.runOnce();
    expect(outcomes[0]).toMatchObject({
      status: "released",
      error: "crash before commit",
    });
    expect(store.get(trigger.id)).toMatchObject({
      status: "queued",
      attempts: 1,
    });
    expect(store.log().some((r) => r.type === "audit")).toBe(false);

    await runner.runOnce();
    expect(store.get(trigger.id)?.status).toBe("done");
    const toWriter = store
      .log()
      .filter((r) => r.type === "message" && r.message.to === "writer");
    expect(toWriter).toHaveLength(1);
  });

  it("redelivers after a process restart and loses nothing", async () => {
    const trigger = fromHuman("planner", "go");
    expect(store.claimNext()?.id).toBe(trigger.id); // claimed, then the process dies
    store.close();

    store = new SqliteStore(dbPath);
    expect(store.recover()).toBe(1);
    const { runner } = setup({
      planner: [[send("writer", "draft")], [text("ok")]],
    });
    await runner.runOnce();

    expect(store.get(trigger.id)).toMatchObject({
      status: "done",
      attempts: 2,
    });
    expect(store.claimNext("writer")?.body).toBe("draft");
  });

  it("writes a remembered note once when the turn is replayed", async () => {
    const note = () => toolCall("remember", { note: "human likes haiku" });
    const { runner } = setup(
      { planner: [[note()], [text("ok")], [note()], [text("ok")]] },
      { store: crashOnNextCommit(store) },
    );
    const trigger = fromHuman("planner", "remember I like haiku");
    await runner.runOnce();
    await runner.runOnce();

    const memory = readFileSync(
      join(root, "agents", "planner", "memory", "MEMORY.md"),
      "utf8",
    );
    expect(memory).toBe(`- human likes haiku <!-- msg:${trigger.id} -->\n`);
  });

  it("uses an edited agent.md on the next turn with no restart", async () => {
    const { runner, fake } = setup({ writer: [[text("one")], [text("two")]] });
    fromHuman("writer", "first");
    await runner.runOnce();
    writeAgent("writer", ["planner"], "Answer in Spanish.");
    fromHuman("writer", "second");
    await runner.runOnce();

    const prompts = fake("writer").requests.map((r) => r.messages[0]?.content);
    expect(prompts[0]).toContain("You are writer.");
    expect(prompts[1]).toContain("Answer in Spanish.");
  });

  it("stops a model that keeps calling tools after the round limit", async () => {
    const { runner, fake } = setup({
      planner: () => [toolCall("remember", { note: "again" })],
    });
    const trigger = fromHuman("planner", "loop");
    await runner.runOnce();

    expect(fake("planner").requests).toHaveLength(MAX_TOOL_ROUNDS + 1);
    expect(store.get(trigger.id)?.status).toBe("done");
    const turn = store.log().find((r) => r.type === "turn");
    expect(turn).toMatchObject({
      turn: { outputText: expect.stringContaining("stopped") },
    });
  });

  it("stops ping-pong agents at maxTurns", async () => {
    const { runner } = setup({
      planner: (req) =>
        lastToolResult(req.messages) ? [text("ok")] : [send("writer", "ping")],
      writer: (req) =>
        lastToolResult(req.messages) ? [text("ok")] : [send("planner", "pong")],
    });
    fromHuman("planner", "start");
    expect(await runner.runUntilIdle({ maxTurns: 6 })).toEqual({
      turns: 6,
      stopped: "max_turns",
    });
  });

  it("releases the message when the model fails, keeping the error", async () => {
    const { runner, outcomes } = setup({
      planner: () => {
        throw new Error("429 rate limited");
      },
    });
    const trigger = fromHuman("planner", "hi");
    await runner.runOnce();

    expect(outcomes[0]?.status).toBe("released");
    expect(store.get(trigger.id)).toMatchObject({
      status: "queued",
      lastError: "429 rate limited",
    });
  });

  it("fails a message addressed to an unknown agent", async () => {
    const { runner } = setup({});
    const trigger = fromHuman("ghost", "hello?");
    await runner.runOnce();
    expect(store.get(trigger.id)).toMatchObject({
      status: "failed",
      lastError: "unknown agent 'ghost'",
    });
  });

  it("is idle with an empty queue", async () => {
    const { runner } = setup({});
    expect(await runner.runOnce()).toBe("idle");
    expect(await runner.runUntilIdle()).toEqual({ turns: 0, stopped: "idle" });
  });
});
