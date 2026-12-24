import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { FakeModel } from "../src/adapters/fake/fake-model.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { runTurn } from "../src/core/app/runners/native.ts";
import { systemClock } from "./clock.ts";
import { crashOnNextCommit, Harness, send, text } from "./harness.ts";
import { hostPorts } from "./ports.ts";
import { prolog, RULES_DIR } from "./prolog.ts";

let h: Harness;
beforeEach(() => {
  h = new Harness();
});
afterEach(() => h.cleanup());

const ALLOW_SEND = { decision: "allow", rule: "can_message/2" };

describe("turn steps", () => {
  it("a native turn stores its model calls and tool calls, and they survive a restart", async () => {
    const { runner } = h.setup({
      planner: [
        [text("Asking writer."), send("writer", "draft it")],
        [text("Done.")],
      ],
    });
    const trigger = h.fromHuman("planner", "write a haiku");
    await runner.runOnce();
    h.reopen();
    expect(h.store.steps.forMessage(trigger.id)).toEqual([
      {
        kind: "model_call",
        round: 1,
        text: "Asking writer.",
        calls: ["send_message"],
      },
      {
        kind: "tool_call",
        name: "send_message",
        args: { to: "writer", body: "draft it" },
        result: expect.stringContaining("writer"),
        decision: ALLOW_SEND,
      },
      { kind: "model_call", round: 2, text: "Done." },
    ]);
  });

  it("a turn that does not commit stores no steps", async () => {
    h.writeAgent("planner", ["writer"]);
    h.writeAgent("writer", []);
    const trigger = h.fromHuman("planner", "hi");
    const deps = {
      clock: systemClock,
      store: crashOnNextCommit(h.store),
      gate: prolog(join(h.root, "agents")).gate,
      ...hostPorts,
      definitions: fsDefinitions(join(h.root, "agents")),
      models: () => new FakeModel([[send("writer", "x")], [text("ok")]]),
    };
    await expect(
      runTurn(
        trigger,
        new Agent({ dir: join(h.root, "agents", "planner") }),
        deps,
      ),
    ).rejects.toThrow("crash before commit");
    expect(h.store.steps.forMessage(trigger.id)).toEqual([]);
  });
});

describe("GET /api/agents/:id", () => {
  const get = async (id: string) => {
    const app = createApp({
      ids: systemIds,
      clock: systemClock,
      store: h.store,
      agentsDir: join(h.root, "agents"),
      token: "t",
      port: 7777,
      rulesDir: RULES_DIR,
      ...prolog(join(h.root, "agents")),
    });
    return app.request(`http://127.0.0.1:7777/api/agents/${id}`, {
      headers: { authorization: "Bearer t" },
    });
  };

  it("shows a running turn's latest metrics and drops it when it finishes (ADR 0053)", async () => {
    const events = new EventBus();
    const app = createApp({
      ids: systemIds,
      clock: systemClock,
      store: h.store,
      agentsDir: join(h.root, "agents"),
      token: "t",
      port: 7777,
      rulesDir: RULES_DIR,
      events,
      ...prolog(join(h.root, "agents")),
    });
    const live = async () => {
      const res = await app.request(
        "http://127.0.0.1:7777/api/agents/planner",
        {
          headers: { authorization: "Bearer t" },
        },
      );
      return ((await res.json()) as { live: unknown[] }).live;
    };
    h.setup({ planner: [] });
    const msg = h.fromHuman("planner", "go");
    events.emit({ type: "turn_started", agent: "planner", message: msg });
    const metrics = {
      inputTokens: 5,
      cachedTokens: 0,
      outputTokens: 1,
      durationMs: 9,
    };
    events.emit({
      type: "turn_metrics",
      agent: "planner",
      messageId: msg.id,
      metrics,
    });
    expect(await live()).toEqual([
      { messageId: msg.id, agent: "planner", thread: msg.thread, metrics },
    ]);
    events.emit({
      type: "turn_finished",
      agent: "planner",
      messageId: msg.id,
      status: "done",
      output: "",
    });
    expect(await live()).toEqual([]);
  });

  it("returns the definition, rules, sessions, pending work and recent turns", async () => {
    const { runner } = h.setup({
      planner: [[send("writer", "draft it")], [text("Done.")]],
    });
    const first = h.fromHuman("planner", "write a haiku");
    await runner.runOnce();
    const queued = h.fromHuman("planner", "and another", "t2");
    h.store.saveSession("planner", "t1", { id: "s-1", promptHash: "h" });
    h.store.approvals.request({
      agent: "planner",
      thread: "t2",
      messageId: queued.id,
      action: "send_message",
      args: { to: "writer" },
      key: "k",
      rule: "tainted_thread/1",
    });

    const res = await get("planner");
    expect(res.status).toBe(200);
    // biome-ignore lint/suspicious/noExplicitAny: a JSON body checked field by field
    const body = (await res.json()) as Record<string, any>;
    expect(body.definition.frontmatter).toMatchObject({
      id: "planner",
      route: "provider",
      canMessage: ["writer"],
    });
    expect(body.definition.frontmatter).not.toHaveProperty("dir");
    expect(body.definition.systemPrompt).toBe("You are planner.");
    expect(body.definition.soul).toBe("");
    expect(body.definition.user).toBe("");
    expect(body.definition.frontmatter).not.toHaveProperty("user");
    expect(body.rules.facts).toEqual([
      "agent(planner)",
      "route(planner, provider)",
      "kind(planner, static)",
      "can_message(planner, writer)",
    ]);
    expect(body.rules.reaches).toEqual(["writer"]);
    expect(body.rules.files).toEqual(
      expect.arrayContaining([
        "core/gate.pl",
        "core/limits.pl",
        "core/reach.pl",
      ]),
    );
    expect(body.sessions).toEqual([
      {
        thread: "t1",
        sessionId: "s-1",
        promptHash: "h",
        updatedAt: expect.any(String),
      },
    ]);
    expect(body.pending.map((m: { body: string }) => m.body)).toEqual([
      "and another",
    ]);
    expect(body.approvals).toEqual([
      expect.objectContaining({ rule: "tainted_thread/1" }),
    ]);
    expect(body.turns).toHaveLength(1);
    expect(body.turns[0]).toMatchObject({
      messageId: first.id,
      thread: "t1",
      from: "human",
      trigger: "write a haiku",
      output: "Done.",
      steps: [
        { kind: "model_call", round: 1, calls: ["send_message"] },
        { kind: "tool_call", name: "send_message", decision: ALLOW_SEND },
        { kind: "model_call", round: 2, text: "Done." },
      ],
      audit: [
        expect.objectContaining({ action: "send_message", decision: "allow" }),
      ],
    });
  });

  it("is 404 for an unknown agent", async () => {
    h.writeAgent("planner", []);
    expect((await get("ghost")).status).toBe(404);
  });

  describe("turn steps without the page loading them all", () => {
    const getPath = async (path: string) => {
      const app = createApp({
        ids: systemIds,
        clock: systemClock,
        store: h.store,
        agentsDir: join(h.root, "agents"),
        token: "t",
        port: 7777,
        rulesDir: RULES_DIR,
        ...prolog(join(h.root, "agents")),
      });
      return app.request(`http://127.0.0.1:7777${path}`, {
        headers: { authorization: "Bearer t" },
      });
    };

    it("counts a turn's steps in the agent details", async () => {
      const { runner } = h.setup({
        planner: [[send("writer", "draft it")], [text("Done.")]],
      });
      h.fromHuman("planner", "write a haiku");
      await runner.runOnce();
      // biome-ignore lint/suspicious/noExplicitAny: a JSON body checked field by field
      const body = (await (await getPath("/api/agents/planner")).json()) as any;
      expect(body.turns[0].stepCount).toBe(3);
    });

    it("serves the steps of one turn of the agent", async () => {
      const { runner } = h.setup({
        planner: [[send("writer", "draft it")], [text("Done.")]],
      });
      const first = h.fromHuman("planner", "write a haiku");
      await runner.runOnce();
      const res = await getPath(`/api/agents/planner/turns/${first.id}/steps`);
      expect(res.status).toBe(200);
      const steps = await res.json();
      expect(steps).toHaveLength(3);
      expect(steps).toEqual(h.store.steps.forMessage(first.id));
    });

    it("is 404 for another agent's turn and for an unknown message", async () => {
      const { runner } = h.setup({
        planner: [[send("writer", "draft it")], [text("Done.")]],
      });
      const first = h.fromHuman("planner", "write a haiku");
      await runner.runOnce();
      expect(
        (await getPath(`/api/agents/writer/turns/${first.id}/steps`)).status,
      ).toBe(404);
      expect(
        (await getPath("/api/agents/planner/turns/nope/steps")).status,
      ).toBe(404);
      expect(
        (await getPath(`/api/agents/ghost/turns/${first.id}/steps`)).status,
      ).toBe(404);
    });
  });
});
