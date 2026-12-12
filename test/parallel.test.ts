import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadAgents } from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { FakeModel } from "../src/adapters/fake/fake-model.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { Dispatcher } from "../src/core/app/dispatcher.ts";
import { NativeRunner } from "../src/core/app/loop.ts";
import type { Agent } from "../src/core/domain/agent.ts";
import type { EventPublisher } from "../src/ports/events.ts";
import { systemClock } from "./clock.ts";
import { hostPorts } from "./ports.ts";
import { prolog } from "./prolog.ts";

// Parallel turns (ADR 0050) and the instance rule (ADR 0049) with models that wait.

let root: string;
let store: SqliteStore;
/** "start:<body>" / "end:<body>", in the order they happened. */
let log: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "parallel-test-"));
  store = new SqliteStore(join(root, "agents.db"));
  log = [];
  model = slow;
  for (const [id, kind] of [
    ["res", "instantiated"],
    ["mon", "static"],
  ]) {
    mkdirSync(join(root, "agents", id as string), { recursive: true });
    writeFileSync(
      join(root, "agents", id as string, "agent.md"),
      `---\nmodel: slow\nkind: ${kind}\n---\nYou are ${id}.\n`,
    );
  }
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

/** A model that takes 40 ms per call and logs when it starts and ends. */
const slow = new FakeModel(async (req) => {
  const text = JSON.stringify(req.messages);
  // The incoming message is the last one; history may hold earlier ones.
  const body = text.match(/\b(?:res|mon)-[a-z0-9-]+/g)?.at(-1) ?? "?";
  log.push(`start:${body}`);
  await sleep(40);
  log.push(`end:${body}`);
  return [FakeModel.text("ok")];
});

/** The model every agent uses; a test may swap it. */
let model: FakeModel = slow;

function dispatcher(events?: EventPublisher) {
  const dir = join(root, "agents");
  const { gate } = prolog(dir);
  return new Dispatcher({
    clock: systemClock,
    store,
    agents: (id) => loadAgents(dir).find((a) => a.id === id),
    instantiated: () =>
      loadAgents(dir).flatMap((a: Agent) =>
        a.load().kind === "instantiated" ? [a.id] : [],
      ),
    runners: {
      native: new NativeRunner({
        ...hostPorts,
        definitions: fsDefinitions(dir),
        clock: systemClock,
        store,
        gate,
        models: () => model,
        ...(events && { events }),
      }),
    },
    gate,
    ...(events && { events }),
  });
}

const send = (to: string, thread: string, body: string) =>
  store.enqueue({ thread, from: "human", to, kind: "tell", body, hops: 0 });

/** Whether the turns for two bodies ran at the same time. */
const overlap = (a: string, b: string) =>
  log.indexOf(`start:${a}`) < log.indexOf(`end:${b}`) &&
  log.indexOf(`start:${b}`) < log.indexOf(`end:${a}`);

describe("parallel turns", () => {
  beforeEach(() => {
    send("res", "t1", "res-t1-a");
    send("res", "t2", "res-t2");
    send("res", "t1", "res-t1-b");
    send("mon", "t1", "mon-a");
    send("mon", "t2", "mon-b");
  });

  it("runs instances side by side, never two turns of one instance", async () => {
    const { turns, stopped } = await dispatcher().runUntilIdle({
      parallel: 4,
      pollMs: 5,
    });
    expect({ turns, stopped }).toEqual({ turns: 5, stopped: "idle" });
    expect(overlap("res-t1-a", "res-t2")).toBe(true);
    expect(overlap("res-t1-a", "mon-a")).toBe(true);
    // Same thread of an instantiated agent: one after the other, in order.
    expect(overlap("res-t1-a", "res-t1-b")).toBe(false);
    expect(log.indexOf("start:res-t1-b")).toBeGreaterThan(
      log.indexOf("end:res-t1-a"),
    );
    // A static agent: one turn at a time across threads.
    expect(overlap("mon-a", "mon-b")).toBe(false);
  });

  it("with parallel 1 never overlaps, in queue order", async () => {
    await dispatcher().runUntilIdle({ parallel: 1 });
    expect(log.filter((e) => e.startsWith("start:"))).toEqual([
      "start:res-t1-a",
      "start:res-t2",
      "start:res-t1-b",
      "start:mon-a",
      "start:mon-b",
    ]);
    for (let i = 0; i < log.length; i += 2) {
      expect(log[i]?.slice(6)).toBe(log[i + 1]?.slice(4));
    }
  });

  it("never runs more than `parallel` turns at once", async () => {
    let now = 0;
    let most = 0;
    const counting = new FakeModel(async () => {
      most = Math.max(most, ++now);
      await sleep(20);
      now--;
      return [FakeModel.text("ok")];
    });
    for (let i = 3; i < 9; i++) send("res", `t${i}`, `res-t${i}`);
    model = counting;
    await dispatcher().runUntilIdle({ parallel: 3, pollMs: 5 });
    expect(most).toBe(3);
  });
});

describe("running turns on the page API", () => {
  it("shows thinking with running: 2 while two turns of one agent run, then idle", async () => {
    const bus = new EventBus();
    const dir = join(root, "agents");
    const app = createApp({
      ids: systemIds,
      clock: systemClock,
      store,
      agentsDir: dir,
      token: "t",
      port: 7777,
      events: bus,
      ...prolog(dir),
    });
    const res = async () =>
      (
        (await (
          await app.request("http://127.0.0.1:7777/api/agents", {
            headers: { authorization: "Bearer t" },
          })
        ).json()) as { id: string; state: string; running: number }[]
      ).find((a) => a.id === "res");
    send("res", "t1", "res-t1");
    send("res", "t2", "res-t2");
    const d = dispatcher(bus);
    const done = d.runUntilIdle({ parallel: 4, pollMs: 5 });
    await sleep(15);
    expect(await res()).toMatchObject({ state: "thinking", running: 2 });
    await done;
    expect(await res()).toMatchObject({ state: "idle", running: 0 });
  });
});
