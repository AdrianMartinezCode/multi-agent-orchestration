import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventBus } from "../src/events.ts";
import { createApp } from "../src/server/app.ts";
import { Harness, send, text } from "./harness.ts";
import { prolog } from "./prolog.ts";

const TOKEN = "t";
const PORT = 7777;
const BASE = `http://127.0.0.1:${PORT}`;
const auth = { authorization: `Bearer ${TOKEN}` };

let h: Harness;
let bus: EventBus;

beforeEach(() => {
  h = new Harness();
  bus = new EventBus();
});

afterEach(() => h.cleanup());

const appFor = () =>
  createApp({
    store: h.store,
    agentsDir: join(h.root, "agents"),
    token: TOKEN,
    port: PORT,
    events: bus,
    ...prolog(join(h.root, "agents")),
  });

type Sse = { event: string; data: Record<string, unknown> };

/** Reads SSE messages from a response body until `stop` matches one. */
async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  stop: (m: Sse) => boolean,
): Promise<Sse[]> {
  const decoder = new TextDecoder();
  const seen: Sse[] = [];
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return seen;
    buffer += decoder.decode(value, { stream: true });
    let end = buffer.indexOf("\n\n");
    while (end >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      end = buffer.indexOf("\n\n");
      const event = block.match(/^event: (.*)$/m)?.[1];
      const data = block.match(/^data: (.*)$/m)?.[1];
      if (!event || !data) continue; // comments: connected, ping
      const m = { event, data: JSON.parse(data) };
      seen.push(m);
      if (stop(m)) return seen;
    }
  }
}

const tick = () => new Promise((r) => setTimeout(r, 10));

describe("GET /api/events", () => {
  it("streams a posted message and the turn it triggers, in order", async () => {
    const { runner } = h.setup(
      { planner: [[send("writer", "draft")], [text("delegated")]] },
      { events: bus },
    );
    const app = appFor();
    const res = await app.request(`${BASE}/api/events`, { headers: auth });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();

    const posted = await app.request(`${BASE}/api/messages`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ to: "planner", body: "write", thread: "t1" }),
    });
    expect(posted.status).toBe(201);
    await runner.runOnce();

    const seen = await readUntil(reader, (m) => m.event === "turn_finished");
    await reader.cancel();
    expect(seen.map((m) => m.event)).toEqual([
      "message_queued",
      "turn_started",
      "model_call",
      "tool_result",
      "model_call",
      "message_queued",
      "turn_finished",
    ]);
    expect(seen[0]?.data).toMatchObject({
      type: "message_queued",
      message: { from: "human", to: "planner", body: "write" },
    });
    expect(seen.at(-1)?.data).toMatchObject({
      agent: "planner",
      status: "done",
      output: "delegated",
    });
  });

  it("unsubscribes when the client disconnects", async () => {
    const app = appFor();
    const baseline = bus.size; // the app's own state listener
    const res = await app.request(`${BASE}/api/events`, { headers: auth });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    await reader.read(); // ": connected"
    expect(bus.size).toBe(baseline + 1);
    await reader.cancel();
    for (let i = 0; i < 50 && bus.size > baseline; i++) await tick();
    expect(bus.size).toBe(baseline);
  });

  it("requires the token", async () => {
    const res = await appFor().request(`${BASE}/api/events`);
    expect(res.status).toBe(401);
  });

  it("reports thinking while a turn runs and idle after it", async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const { runner } = h.setup(
      {
        planner: async () => {
          await gate;
          return [text("done")];
        },
      },
      { events: bus },
    );
    const app = appFor();
    const stateOf = async (id: string) => {
      const agents = (await (
        await app.request(`${BASE}/api/agents`, { headers: auth })
      ).json()) as { id: string; state: string }[];
      return agents.find((a) => a.id === id)?.state;
    };
    h.fromHuman("planner", "go");

    const turn = runner.runOnce();
    await tick();
    expect(await stateOf("planner")).toBe("thinking");
    release();
    await turn;
    expect(await stateOf("planner")).toBe("idle");
  });
});
