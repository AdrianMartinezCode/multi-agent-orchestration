// runner: code, the agent's own run(turn) from agent.ts (ADR 0084).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FsAgent as Agent,
  loadAgents,
} from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { Dispatcher } from "../src/core/app/dispatcher.ts";
import { CodeRunner } from "../src/core/app/runners/code.ts";
import type { LiveEvent } from "../src/core/domain/events.ts";
import { systemClock } from "./clock.ts";
import { hostPorts } from "./ports.ts";
import { prolog } from "./prolog.ts";

let root: string;
let agentsDir: string;
let store: SqliteStore;
let events: LiveEvent[];
let dispatcher: Dispatcher;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "code-runner-"));
  agentsDir = join(root, "agents");
  store = new SqliteStore(join(root, "agents.db"));
  write("lead", "agent.md", "---\nmodel: m\ncan_message: [bot]\n---\nLead.\n");
  write(
    "bot",
    "agent.md",
    "---\nrunner: code\ncan_message: [lead]\n---\nA bot.\n",
  );
  const bus = new EventBus();
  events = [];
  bus.subscribe((e) => events.push(e));
  const { gate } = prolog(agentsDir);
  dispatcher = new Dispatcher({
    clock: systemClock,
    store,
    agents: (id) => loadAgents(agentsDir).find((a) => a.id === id),
    runners: {
      code: new CodeRunner({
        ids: systemIds,
        clock: systemClock,
        store,
        gate,
        actionKey: hostPorts.actionKey,
        workspace: hostPorts.workspace,
        definitions: fsDefinitions(agentsDir),
        events: bus,
      }),
    },
    gate,
    events: bus,
  });
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

let bump = 0;
function write(agent: string, file: string, text: string) {
  const path = join(agentsDir, agent, file);
  mkdirSync(join(path, ".."), { recursive: true });
  // A changed size busts the import cache, like an edit would.
  writeFileSync(path, text + " ".repeat(bump++));
}

const run = (body: string) =>
  write(
    "bot",
    "agent.ts",
    `export default { run: async (turn) => { ${body} } };\n`,
  );

const toBot = (body: string, thread = "t1") =>
  store.enqueue({
    thread,
    from: "human",
    to: "bot",
    kind: "tell",
    body,
    hops: 0,
  });

const messagesTo = (to: string) =>
  store
    .log()
    .flatMap((r) =>
      r.type === "message" && r.message.to === to ? [r.message] : [],
    );

describe("runner: code (ADR 0084)", () => {
  it("loads without a model, on route code, and rejects another kind's keys", () => {
    const spec = new Agent({ dir: join(agentsDir, "bot") }).load();
    expect(spec).toMatchObject({ runner: "code", route: "code" });
    expect(spec).not.toHaveProperty("model");
    write("bot", "agent.md", "---\nrunner: code\nbash: [ls]\n---\nA bot.\n");
    expect(() => new Agent({ dir: join(agentsDir, "bot") }).load()).toThrow(
      /"bash" is read by runner claude-cli, claude-sdk, antigravity-cli, not code/,
    );
  });

  it("runs the turn: gated tools, held sends committed with the turn, steps and live events", async () => {
    run(`
      const sent = await turn.tool("send_message", { to: "lead", body: "hi from " + turn.agent });
      const denied = await turn.tool("send_message", { to: "nobody", body: "x" });
      return sent + " | " + denied;
    `);
    const trigger = toBot("start");
    await dispatcher.runOnce();

    expect(store.get(trigger.id)?.status).toBe("done");
    const [sent] = messagesTo("lead");
    expect(sent).toMatchObject({
      from: "bot",
      body: "hi from bot",
      cause: trigger.id,
    });
    const results = events.flatMap((e) =>
      e.type === "tool_result" ? [e] : [],
    );
    expect(results.map((e) => e.decision?.rule)).toEqual([
      "can_message/2",
      "can_message/2",
    ]);
    const finished = events.find((e) => e.type === "turn_finished");
    expect(finished).toMatchObject({ status: "done" });
    expect((finished as { output: string }).output).toMatch(
      /^sent to lead \| .*can_message/,
    );
    expect(store.steps.forMessage(trigger.id).map((s) => s.kind)).toEqual([
      "tool_call",
      "tool_call",
    ]);
  });

  it("can call its own code tools and sees the thread history", async () => {
    write(
      "bot",
      "agent.ts",
      `export default {
        tools: [{ name: "echo", description: "d", parameters: { type: "object" }, run: (a) => "echo " + a.x }],
        run: async (turn) => (await turn.tool("echo", { x: turn.body })) + " after " + turn.history.map((m) => m.body).join(","),
      };\n`,
    );
    toBot("one");
    await dispatcher.runOnce();
    toBot("two");
    await dispatcher.runOnce();
    const outputs = events.flatMap((e) =>
      e.type === "turn_finished" ? [(e as { output?: string }).output] : [],
    );
    expect(outputs).toEqual(["echo one after ", "echo two after one"]);
  });

  it("releases on a throw without committing what it sent, and needs a run", async () => {
    run(
      `await turn.tool("send_message", { to: "lead", body: "half" }); throw new Error("crashed");`,
    );
    const trigger = toBot("go");
    await dispatcher.runOnce();
    expect(store.get(trigger.id)).toMatchObject({
      status: "queued",
      lastError: "crashed",
    });
    expect(messagesTo("lead")).toEqual([]);

    write("bot", "agent.ts", "export default {};\n");
    await dispatcher.runOnce();
    expect(store.get(trigger.id)?.lastError).toMatch(/agent.ts has no run/);
  });
});
