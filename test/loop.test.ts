import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_TOOL_ROUNDS } from "../src/core/app/runners/native.ts";
import {
  crashOnNextCommit,
  Harness,
  lastToolResult,
  send,
  text,
  toolCall,
} from "./harness.ts";

let h: Harness;
const setup = (...args: Parameters<Harness["setup"]>) => h.setup(...args);
const fromHuman = (to: string, body: string) => h.fromHuman(to, body);
const writeAgent = (...args: Parameters<Harness["writeAgent"]>) =>
  h.writeAgent(...args);

beforeEach(() => {
  h = new Harness();
});

afterEach(() => h.cleanup());

describe("NativeRunner", () => {
  it("turns a send_message call into a queued message in the same thread", async () => {
    const { runner } = setup({
      planner: [[send("writer", "draft a haiku")], [text("ok")]],
    });
    const trigger = fromHuman("planner", "write a haiku");

    expect(await runner.runOnce()).toBe("worked");

    expect(h.store.get(trigger.id)?.status).toBe("done");
    const out = h.store.claimNext("writer");
    expect(out).toMatchObject({
      thread: "t1",
      from: "planner",
      to: "writer",
      body: "draft a haiku",
      hops: 1,
      replyTo: trigger.id,
      cause: trigger.id,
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

    const rows = h.store.log();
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

    expect(h.store.claimNext("writer")).toBeNull();
    const audit = h.store.log().find((r) => r.type === "audit");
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
      { store: crashOnNextCommit(h.store) },
    );
    const trigger = fromHuman("planner", "go");

    await runner.runOnce();
    expect(outcomes[0]).toMatchObject({
      status: "released",
      error: "crash before commit",
    });
    expect(h.store.get(trigger.id)).toMatchObject({
      status: "queued",
      attempts: 1,
    });
    expect(h.store.log().some((r) => r.type === "audit")).toBe(false);

    await runner.runOnce();
    expect(h.store.get(trigger.id)?.status).toBe("done");
    const toWriter = h.store
      .log()
      .filter((r) => r.type === "message" && r.message.to === "writer");
    expect(toWriter).toHaveLength(1);
  });

  it("redelivers after a process restart and loses nothing", async () => {
    const trigger = fromHuman("planner", "go");
    expect(h.store.claimNext()?.id).toBe(trigger.id); // claimed, then the process dies
    h.reopen();
    expect(h.store.recover()).toBe(1);
    const { runner } = setup({
      planner: [[send("writer", "draft")], [text("ok")]],
    });
    await runner.runOnce();

    expect(h.store.get(trigger.id)).toMatchObject({
      status: "done",
      attempts: 2,
    });
    expect(h.store.claimNext("writer")?.body).toBe("draft");
  });

  it("writes a remembered note once when the turn is replayed", async () => {
    const note = () =>
      toolCall("remember", {
        note: "human likes haiku",
        scope: "role",
        topic: "human",
        description: "What the human likes",
      });
    const { runner, fake } = setup(
      { planner: [[note()], [text("ok")], [note()], [text("ok")]] },
      { store: crashOnNextCommit(h.store) },
    );
    const trigger = fromHuman("planner", "remember I like haiku");
    await runner.runOnce();
    await runner.runOnce();

    // In the injected memory root, not inside the agent's folder (ADR 0125).
    const memory = readFileSync(
      join(h.root, "data", "memory", "planner", "role", "human.md"),
      "utf8",
    );
    expect(memory).toMatch(
      new RegExp(`---\\n- human likes haiku <!-- msg:${trigger.id} -->\\n$`),
    );
    // The replayed turn's system message lists the topic.
    const system = fake("planner").requests[2]?.messages[0]?.content;
    expect(system).toContain("- `human` (1 note, ");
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
    expect(h.store.get(trigger.id)?.status).toBe("done");
    const turn = h.store.log().find((r) => r.type === "turn");
    expect(turn).toMatchObject({
      turn: { outputText: expect.stringContaining("stopped") },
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
    expect(h.store.get(trigger.id)).toMatchObject({
      status: "queued",
      lastError: "429 rate limited",
    });
  });

  it("fails a message addressed to an unknown agent", async () => {
    const { runner } = setup({});
    const trigger = fromHuman("ghost", "hello?");
    await runner.runOnce();
    expect(h.store.get(trigger.id)).toMatchObject({
      status: "failed",
      lastError: "unknown agent 'ghost'",
    });
  });

  it("fails a message to an agent whose runner kind has no runner", async () => {
    const { runner, outcomes } = setup({});
    writeFileSync(
      join(h.root, "agents", "planner", "agent.md"),
      "---\nroute: claude-code\nworkspace: repo\n---\nCode.\n",
    );
    const trigger = fromHuman("planner", "fix the bug");
    await runner.runOnce();
    expect(h.store.get(trigger.id)).toMatchObject({
      status: "failed",
      lastError: "no runner 'claude-cli'",
    });
    expect(outcomes[0]?.status).toBe("failed");
  });

  it("is idle with an empty queue", async () => {
    const { runner } = setup({});
    expect(await runner.runOnce()).toBe("idle");
    expect(await runner.runUntilIdle()).toEqual({ turns: 0, stopped: "idle" });
  });

  it("measures a native turn: tokens, context and time; no process numbers (ADR 0053)", async () => {
    const usage = (inputTokens: number, outputTokens: number) => ({
      type: "done" as const,
      usage: { inputTokens, outputTokens },
    });
    const { runner } = h.setup({
      planner: [
        [send("writer", "draft"), usage(100, 10)],
        [text("ok"), usage(150, 5)],
      ],
    });
    const trigger = h.fromHuman("planner", "go");
    await runner.runOnce();
    const turn = h.store
      .activity("planner")
      .turns.find((t) => t.messageId === trigger.id);
    expect(turn?.metrics).toMatchObject({
      contextTokens: 150,
      inputTokens: 250,
      cachedTokens: 0,
      outputTokens: 15,
    });
    expect(turn?.metrics?.durationMs).toBeGreaterThanOrEqual(0);
    expect(turn?.metrics).not.toHaveProperty("peakRssBytes");
    expect(turn?.metrics).not.toHaveProperty("contextWindow");
  });
});
