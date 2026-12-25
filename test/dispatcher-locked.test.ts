import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { cancelThread } from "../src/core/app/cancel.ts";
import { Dispatcher } from "../src/core/app/dispatcher.ts";
import { isBusy } from "../src/core/app/when-free.ts";
import type { Agent } from "../src/core/domain/agent.ts";
import type { Envelope } from "../src/core/domain/types.ts";
import type { Gate } from "../src/ports/gate.ts";
import type { TurnOutcome, TurnResult } from "../src/ports/runner.ts";
import { testClock } from "./clock.ts";

// A locked database around the dispatcher's writes about claimed messages (ADR 0187).

let root: string;
let store: SqliteStore;
/** Store method → how many more calls find the database locked. */
let locks: Map<string, number>;
/** Calls that found it locked. */
let hits: number;
/** Bodies the runner was called with, in order. */
let calls: string[];
let outcomes: TurnOutcome[];
/** Ends the turns that block; after it, none blocks. */
let finishTurns: () => void;
let turnsMayEnd: Promise<void>;
let run: Promise<unknown> | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "dispatcher-locked-test-"));
  store = new SqliteStore(join(root, "agents.db"));
  locks = new Map();
  hits = 0;
  calls = [];
  outcomes = [];
  turnsMayEnd = new Promise((resolve) => {
    finishTurns = resolve;
  });
  run = undefined;
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
});
afterEach(async () => {
  // Lets a loop a failed test left behind end, before the store closes.
  locks.clear();
  finishTurns();
  await run?.catch(() => {});
  vi.restoreAllMocks();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

function lockedStore(): SqliteStore {
  return new Proxy(store, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const left = locks.get(prop as string) ?? 0;
        if (left > 0) {
          locks.set(prop as string, left - 1);
          hits++;
          throw Object.assign(new Error("database is locked"), {
            code: "SQLITE_BUSY",
          });
        }
        return value.apply(target, args);
      };
    },
  });
}

const lock = (method: string, times = Number.POSITIVE_INFINITY) =>
  locks.set(method, times);
const unlock = () => locks.clear();

/** Starts `runUntilIdle` over fake agents, a fake gate and a fake runner. */
function start(
  opts: {
    parallel?: number;
    rule?: string;
    brokenAgent?: boolean;
    deliver?: (message: Envelope) => Promise<TurnResult>;
  } = {},
) {
  const gate: Gate = async () =>
    opts.rule
      ? { decision: "deny", rule: opts.rule }
      : { decision: "allow", rule: "test" };
  const dispatcher = new Dispatcher({
    // Retries and queue polls come around at once.
    clock: { ...testClock(), sleep: () => sleep(1) },
    store: lockedStore(),
    agents: (id) =>
      ({
        id,
        load: () => {
          if (opts.brokenAgent) throw new Error("bad agent.md");
          return { id, runner: "native" };
        },
        loadWithCode: () => Promise.reject(new Error("no code")),
      }) as unknown as Agent,
    runners: {
      native: {
        deliver: async (message) => {
          calls.push(message.body);
          return (await opts.deliver?.(message)) ?? { status: "done" };
        },
      },
    },
    gate,
    onTurn: (o) => outcomes.push(o),
  });
  const result = dispatcher.runUntilIdle({
    parallel: opts.parallel ?? 1,
    pollMs: 1,
    maxTurns: 10,
  });
  result.catch(() => {});
  run = result;
  return result;
}

const enqueue = (to: string, body: string, thread = `thread-${body}`) =>
  store.enqueue({ thread, from: "human", to, kind: "tell", body, hops: 0 });

function enqueueTask(to: string, body: string) {
  const task = store.tasks.create({
    agent: to,
    requestedBy: "human",
    input: body,
  });
  return { task, message: enqueue(to, body, task.thread) };
}

async function until(what: string, condition: () => boolean) {
  // At least 2 s: a loaded machine is slow to reach a turn.
  for (let i = 0; i < 1000; i++) {
    if (condition()) return;
    await sleep(2);
  }
  throw new Error(`timed out waiting until ${what}`);
}

/** A turn the runner ends as failed, which the dispatcher then settles. */
const failTurn = (message: Envelope): TurnResult => {
  store.fail(message.id, "boom");
  return { status: "failed", error: "boom" };
};

describe("dispatcher with a locked database", () => {
  it("retries the start-run and settle-task writes until the turn is settled", async () => {
    const { task, message } = enqueueTask("a", "one");
    lock("transaction", 1);
    const result = start({
      deliver: async (m) => {
        lock("transaction", 1);
        return failTurn(m);
      },
    });

    await expect(result).resolves.toEqual({ turns: 1, stopped: "idle" });
    expect(hits).toBe(2);
    expect(calls).toEqual(["one"]);
    expect(store.get(message.id)?.status).toBe("failed");
    expect(store.tasks.get(task.id)?.state).toBe("failed");
    expect(store.tasks.events(task.id).map((e) => e.type)).toEqual(
      expect.arrayContaining(["run.started", "run.done"]),
    );
  });

  it.each(["start-run", "settle-task"])(
    "claims no other turn while a %s write waits",
    async (write) => {
      enqueueTask("a", "one");
      if (write === "start-run") lock("transaction");
      const result = start({
        parallel: 2,
        deliver: async (m) => {
          if (m.body !== "one") return { status: "done" };
          if (write === "settle-task") lock("transaction");
          return failTurn(m);
        },
      });
      await until("the write waits", () => hits > 0);

      const other = enqueue("b", "two");
      await sleep(30);
      expect(store.get(other.id)?.status).toBe("queued");

      unlock();
      await result;
      expect(calls).toEqual(["one", "two"]);
    },
  );

  it("keeps polling the queue after a start-run write had to wait while another turn runs", async () => {
    enqueue("a", "long");
    start({
      parallel: 3,
      deliver: async () => {
        await turnsMayEnd;
        return { status: "done" };
      },
    });
    await until("the first turn runs", () => calls.length === 1);

    lock("transaction");
    enqueue("b", "waited");
    await until("the start-run write waits", () => hits > 0);
    await sleep(20);
    unlock();
    await until("the waiting turn runs", () => calls.includes("waited"));

    enqueue("c", "new");
    await until("the new message starts while the long turns run", () =>
      calls.includes("new"),
    );
  });

  it("does not run a turn cancelled while its start-run write waited", async () => {
    const message = enqueue("a", "one");
    lock("transaction");
    const result = start();
    await until("the start-run write waits", () => hits > 0);

    cancelThread({ store }, message.thread);
    unlock();
    await result;

    expect(calls).toEqual([]);
    expect(outcomes.map((o) => o.status)).toEqual(["cancelled"]);
    expect(store.get(message.id)?.status).toBe("failed");
  });

  it("reports cancelled when a broken agent's message is cancelled while its release waits", async () => {
    const message = enqueue("a", "one");
    lock("release");
    const result = start({ brokenAgent: true });
    await until("the release write waits", () => hits > 0);

    cancelThread({ store }, message.thread);
    unlock();

    await expect(result).resolves.toMatchObject({ stopped: "idle" });
    expect(outcomes.map((o) => o.status)).toEqual(["cancelled"]);
    expect(store.get(message.id)?.status).toBe("failed");
  });

  it.each([
    ["release", { brokenAgent: true }, "idle"],
    ["unclaim", { rule: "rules_error/0" }, "paused"],
  ])(
    "lets no other process cancel between the check and the %s",
    async (_write, opts, stopped) => {
      const message = enqueue("a", "one");
      const other = new SqliteStore(join(root, "agents.db"));
      const get = store.get.bind(store);
      let tried = false;
      vi.spyOn(store, "get").mockImplementation((id) => {
        const found = get(id);
        if (!tried) {
          tried = true;
          // A CLI cancel right after the read: it must wait for our lock.
          try {
            cancelThread({ store: other }, message.thread);
          } catch (err) {
            if (!isBusy(err)) throw err;
          }
        }
        return found;
      });

      try {
        await expect(start(opts)).resolves.toMatchObject({ stopped });
        expect(tried).toBe(true);
      } finally {
        other.close();
      }
    },
    // The other connection waits its whole busy timeout.
    20_000,
  );

  it("pauses when a message is cancelled while its unclaim on a rules error waits", async () => {
    const message = enqueue("a", "one");
    lock("unclaim");
    const result = start({ rule: "rules_error/0" });
    await until("the unclaim write waits", () => hits > 0);

    cancelThread({ store }, message.thread);
    unlock();

    await expect(result).resolves.toMatchObject({ stopped: "paused" });
    expect(store.get(message.id)?.status).toBe("failed");
  });
});
