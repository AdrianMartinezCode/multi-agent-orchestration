import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../src/adapters/cli/main.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import {
  CANCELLED,
  CancelRegistry,
  cancelThread,
} from "../src/core/app/cancel.ts";
import { type LiveEvent, stateAfter } from "../src/core/domain/events.ts";
import { systemClock } from "./clock.ts";
import { Harness, send, text } from "./harness.ts";
import { prolog, RULES_DIR } from "./prolog.ts";

let h: Harness;
beforeEach(() => {
  h = new Harness();
});
afterEach(() => h.cleanup());

const toWriter = () =>
  h.store
    .log()
    .flatMap((r) =>
      r.type === "message" && r.message.to === "writer" ? [r.message] : [],
    );

describe("agent state after a cancelled turn", () => {
  it("is idle, not error", () => {
    expect(
      stateAfter(
        {
          type: "turn_finished",
          agent: "coder",
          messageId: "m",
          status: "cancelled",
          at: "x",
        },
        { last: "idle", running: 1 },
      ),
    ).toEqual({ agent: "coder", run: { last: "idle", running: 0 } });
  });
});

describe("store.cancelThread (ADR 0058)", () => {
  it("fails the thread's queued and claimed messages only", () => {
    const a = h.fromHuman("planner", "a");
    const b = h.fromHuman("planner", "b");
    const other = h.fromHuman("planner", "c", "t2");
    h.store.claimNext("planner"); // a is claimed
    expect(h.store.cancelThread("t1", CANCELLED)).toEqual([a.id, b.id]);
    expect(h.store.get(a.id)).toMatchObject({
      status: "failed",
      lastError: CANCELLED,
    });
    expect(h.store.get(b.id)).toMatchObject({
      status: "failed",
      lastError: CANCELLED,
    });
    expect(h.store.get(other.id)?.status).toBe("queued");
    expect(h.store.cancelThread("t1", CANCELLED)).toEqual([]);
    expect(h.store.threads().find((t) => t.id === "t2")?.active).toBe(1);
    expect(h.store.threads().find((t) => t.id === "t1")?.active).toBe(0);
  });
});

describe("cancelling a native turn", () => {
  it("stops before the next round and commits nothing", async () => {
    const cancels = new CancelRegistry(systemClock);
    const events = new EventBus();
    const seen: LiveEvent[] = [];
    events.subscribe((e) => seen.push(e));
    const { runner, outcomes } = h.setup(
      {
        planner: (_req, call) => {
          if (call === 0) {
            // The human presses Stop while the first reply comes back.
            cancelThread({ store: h.store, cancels, events }, "t1");
            return [send("writer", "draft")];
          }
          return [text("ok")];
        },
      },
      { cancels, events },
    );
    const msg = h.fromHuman("planner", "go");
    await runner.runOnce();
    expect(outcomes[0]).toMatchObject({
      status: "cancelled",
      error: CANCELLED,
    });
    expect(h.store.get(msg.id)).toMatchObject({
      status: "failed",
      lastError: CANCELLED,
    });
    expect(toWriter()).toEqual([]);
    expect(h.store.activity("planner").turns).toEqual([]);
    expect(seen.find((e) => e.type === "thread_cancelled")).toMatchObject({
      thread: "t1",
      messageIds: [msg.id],
    });
    expect(seen.find((e) => e.type === "turn_finished")).toMatchObject({
      status: "cancelled",
    });
  });

  it("a cancel from another process (no abort) still keeps the turn from committing", async () => {
    const { runner, outcomes } = h.setup({
      planner: (_req, call) => {
        if (call === 1) h.store.cancelThread("t1", CANCELLED); // e.g. `pnpm cli cancel`
        return call === 0 ? [send("writer", "draft")] : [text("ok")];
      },
    });
    const msg = h.fromHuman("planner", "go");
    await runner.runOnce();
    expect(outcomes[0]?.status).toBe("cancelled");
    expect(h.store.get(msg.id)?.status).toBe("failed");
    expect(toWriter()).toEqual([]);
  });

  it("queued messages of a cancelled thread never run", async () => {
    const { runner, outcomes } = h.setup({
      planner: [[text("should not run")]],
    });
    h.fromHuman("planner", "oops, wrong message");
    cancelThread({ store: h.store }, "t1");
    await runner.runOnce();
    expect(outcomes).toEqual([]);
  });
});

describe("POST /api/threads/:id/cancel and cli cancel", () => {
  it("cancels over the API, 404 for an unknown thread", async () => {
    h.setup({});
    const msg = h.fromHuman("planner", "oops");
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
    const post = (id: string) =>
      app.request(`http://127.0.0.1:7777/api/threads/${id}/cancel`, {
        method: "POST",
        headers: { authorization: "Bearer t" },
      });
    const res = await post("t1");
    expect(await res.json()).toEqual({
      messageIds: [msg.id],
      stopped: 0,
      dismissed: 0,
    });
    expect((await post("nope")).status).toBe(404);
  });

  it("cancels from the CLI", async () => {
    h.setup({});
    h.fromHuman("planner", "oops");
    h.store.close();
    const out: string[] = [];
    const cli = (...args: string[]) =>
      main([...args, "--db", h.dbPath, "--agents", join(h.root, "agents")], {
        out: (l) => out.push(l),
        err: (l) => out.push(l),
      });
    expect(await cli("cancel", "t1")).toBe(0);
    expect(out.at(-1)).toBe("cancelled 1 message(s) in thread t1");
    expect(await cli("cancel", "t1")).toBe(0);
    expect(out.at(-1)).toBe("nothing to cancel in thread t1");
    h.store = new SqliteStore(h.dbPath);
  });
});
