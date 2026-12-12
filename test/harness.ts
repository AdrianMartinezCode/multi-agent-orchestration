import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CapabilityConnector,
  capabilityHost,
} from "../src/adapters/capabilities/session.ts";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { FakeModel, type FakeScript } from "../src/adapters/fake/fake-model.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import type { CancelRegistry } from "../src/core/app/cancel.ts";
import { Dispatcher } from "../src/core/app/dispatcher.ts";
import { NativeRunner } from "../src/core/app/loop.ts";
import type { AgentId, ChatMessage } from "../src/core/domain/types.ts";
import type { EventPublisher } from "../src/ports/events.ts";
import type { Gate } from "../src/ports/gate.ts";
import type { TurnOutcome } from "../src/ports/runner.ts";
import type { Store } from "../src/ports/store/store.ts";
import { systemClock } from "./clock.ts";
import { hostPorts } from "./ports.ts";
import { prolog } from "./prolog.ts";

export const { text, toolCall } = FakeModel;
export const send = (to: string, body: string) =>
  toolCall("send_message", { to, body });

export const lastToolResult = (messages: ChatMessage[]) => {
  const last = messages.at(-1);
  return last?.role === "tool" ? last.content : undefined;
};

/** A temp folder with `agents/` and a SQLite file; call `cleanup()` after each test. */
export class Harness {
  readonly root = mkdtempSync(join(tmpdir(), "loop-test-"));
  readonly dbPath = join(this.root, "agents.db");
  store = new SqliteStore(this.dbPath);

  writeAgent(id: string, canMessage: string[], prompt = `You are ${id}.`) {
    const dir = join(this.root, "agents", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "agent.md"),
      `---\nmodel: ${id}-model\ncan_message: [${canMessage.join(", ")}]\n---\n${prompt}\n`,
    );
    return dir;
  }

  /**
   * A runner over planner and writer, plus any other agent a script names
   * (written with no messaging edges), each with its own scripted FakeModel.
   */
  setup(
    scripts: Record<AgentId, FakeScript>,
    opts: {
      plannerCanMessage?: string[];
      store?: Store;
      events?: EventPublisher;
      /** Wraps the Prolog gate, e.g. to force a turn decision. */
      gate?: (gate: Gate) => Gate;
      /** Rules other than rules/ (one folder per test file, see prolog.ts). */
      rulesDir?: string;
      /** Running turns a test can cancel (ADR 0058). */
      cancels?: CancelRegistry;
      /** Starts capability servers (ADR 0100); a fake in tests. */
      connect?: CapabilityConnector;
    } = {},
  ) {
    this.writeAgent("planner", opts.plannerCanMessage ?? ["writer"]);
    this.writeAgent("writer", ["planner"]);
    const ids = [...new Set(["planner", "writer", ...Object.keys(scripts)])];
    for (const id of ids.slice(2)) this.writeAgent(id, []);
    const fakes = new Map(
      Object.entries(scripts).map(([id, s]) => [
        `${id}-model`,
        new FakeModel(s),
      ]),
    );
    const agents = new Map(
      ids.map((id) => [
        id,
        new Agent({
          dir: join(this.root, "agents", id),
          // Never the real data/memory under the process root (ADR 0125).
          memoryRoot: join(this.root, "data", "memory"),
        }),
      ]),
    );
    const outcomes: TurnOutcome[] = [];
    const store = opts.store ?? this.store;
    const real = prolog(join(this.root, "agents"), {
      ...(opts.rulesDir && { rulesDir: opts.rulesDir }),
      granted: (agent, key) => store.approvals.grantFor(agent, key) !== null,
    }).gate;
    const gate = opts.gate ? opts.gate(real) : real;
    const native = new NativeRunner({
      clock: systemClock,
      store,
      gate,
      models: (alias) => {
        const fake = fakes.get(alias);
        if (!fake) throw new Error(`no fake model for ${alias}`);
        return fake;
      },
      ...(opts.events && { events: opts.events }),
      ...hostPorts,
      definitions: fsDefinitions(join(this.root, "agents")),
      ...(opts.connect && { capabilities: capabilityHost(opts.connect) }),
    });
    const runner = new Dispatcher({
      clock: systemClock,
      store,
      agents: (id) => agents.get(id),
      runners: { native },
      gate,
      onTurn: (o) => outcomes.push(o),
      ...(opts.events && { events: opts.events }),
      ...(opts.cancels && { cancels: opts.cancels }),
    });
    return {
      runner,
      outcomes,
      fake: (id: AgentId) => fakes.get(`${id}-model`) as FakeModel,
    };
  }

  fromHuman(to: string, body: string, thread = "t1") {
    return this.store.enqueue({
      thread,
      from: "human",
      to,
      kind: "tell",
      body,
      hops: 0,
    });
  }

  /** Closes the store and opens the same file again, like a process restart. */
  reopen() {
    this.store.close();
    this.store = new SqliteStore(this.dbPath);
  }

  cleanup() {
    this.store.close();
    rmSync(this.root, { recursive: true, force: true });
  }
}

/** Makes the next `saveTurn` throw, simulating a crash before the turn commits. */
export function crashOnNextCommit(s: SqliteStore): Store {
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
