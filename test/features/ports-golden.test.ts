// Records what the engine writes and publishes today, before phase 5 of the
// hexagonal move (ADR 0142) puts the clock, ids, env, events and host behind
// ports: (1) a dispatcher run of native turns with FakeModel, a task made and
// finished between two agents, and (2) one outside `create_task`. Times and
// generated ids are masked, so the file must stay the same after every step of
// the phase. GOLDEN_RECORD=1 rewrites test/features/ports-golden.json (then
// run pnpm format); otherwise any difference fails.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, describe, it } from "vitest";
import { createApp } from "../../src/adapters/http/app.ts";
import { EventBus } from "../../src/adapters/memory/event-bus.ts";
import { systemIds } from "../../src/adapters/system/ids.ts";
import { recordTaskToolCalls } from "../../src/core/app/tasks.ts";
import type { LiveEvent } from "../../src/core/domain/events.ts";
import type { LogRow } from "../../src/ports/store/store.ts";
import { systemClock } from "../clock.ts";
import { Harness, text, toolCall } from "../harness.ts";
import { golden, Masker } from "./golden.ts";
import { TasksWorld } from "./tasks-golden-helpers.ts";

const check = golden(join(import.meta.dirname, "ports-golden.json"));

/** Names each FakeModel call id by first appearance (the counter is per process). */
function nameCallIds<T>(value: T): T {
  const seen = new Map<string, string>();
  const json = JSON.stringify(value).replace(/\bcall_\d+\b/g, (id) => {
    if (!seen.has(id)) seen.set(id, `<call${seen.size}>`);
    return seen.get(id) as string;
  });
  return JSON.parse(json) as T;
}

/**
 * The log rows by kind. `store.log()` orders rows by time, and rows written in
 * the same millisecond have no fixed order between kinds (nor between turns),
 * so each kind keeps its own order and turns follow their messages.
 */
function byKind(rows: LogRow[]) {
  const messages = rows.filter((r) => r.type === "message");
  const order = messages.map((r) => r.message.id);
  const turns = rows.filter((r) => r.type === "turn");
  turns.sort(
    (a, b) => order.indexOf(a.turn.messageId) - order.indexOf(b.turn.messageId),
  );
  return {
    messages,
    audit: rows.filter((r) => r.type === "audit"),
    turns,
  };
}

describe("ports golden (before phase 5)", () => {
  let h: Harness | undefined;
  let w: TasksWorld | undefined;
  afterEach(() => {
    h?.cleanup();
    w?.cleanup();
    h = w = undefined;
  });

  it("1. a dispatcher run of native turns with FakeModel", async () => {
    h = new Harness();
    const events = new EventBus();
    const live: LiveEvent[] = [];
    events.subscribe((e) => live.push(e));
    const { runner, outcomes } = h.setup(
      {
        planner: [
          [
            toolCall("create_task", {
              agent: "writer",
              input: "Draft the intro.",
            }),
            toolCall("send_message", {
              to: "writer",
              body: "FYI: casual tone",
            }),
          ],
          [text("Asked writer.")],
          [text("Got it.")],
        ],
        writer: [[text("Here is the intro.")], [text("Noted.")]],
      },
      { events },
    );
    const file = join(h.root, "agents", "writer", "agent.md");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        "---\n",
        "---\naccepts_tasks_from: [planner]\n",
      ),
    );
    recordTaskToolCalls(h.store, events);
    h.fromHuman("planner", "plan the post");
    const run = await runner.runUntilIdle();

    const store = h.store;
    const tasks = store.tasks
      .list({ limit: 100 })
      .reverse()
      .map((task) => ({ task, events: store.tasks.events(task.id) }));
    const masker = new Masker(h.root);
    const out = masker.mask(
      nameCallIds({
        run,
        outcomes,
        live,
        log: byKind(store.log({ limit: 1000 })),
        threads: store.threads().sort((a, b) => a.id.localeCompare(b.id)),
        tasks,
        queued: store.queuedCounts(),
      }),
    );
    check("native.dispatcher", out);
  });

  it("2. an outside caller's create_task", async () => {
    w = new TasksWorld();
    const world = w;
    const app = createApp({
      ids: systemIds,
      clock: systemClock,
      store: world.auditedStore(),
      agentsDir: world.agentsDir,
      token: "page-token",
      port: 7777,
      ...world.rules,
      gate: world.gate,
    });
    const token = world.store.externals.add("term").token;
    const client = new Client({ name: "ports-golden", version: "0" });
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL("http://127.0.0.1:7777/mcp/external"),
        {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
          fetch: async (url, init) => app.request(String(url), init),
        },
      ),
    );
    const res = await client.callTool({
      name: "create_task",
      arguments: { agent: "single", input: "Do one thing" },
    });
    const body = (res.content as { text: string }[])[0]?.text ?? "";
    check(
      "external.create_task",
      world.mask({
        isError: res.isError ?? false,
        result: JSON.parse(body),
        gate: world.gateLog,
        audit: world.storeAudit,
        tasks: world.allTasks(),
        log: byKind(world.store.log({ limit: 1000 })),
      }),
    );
  });
});
