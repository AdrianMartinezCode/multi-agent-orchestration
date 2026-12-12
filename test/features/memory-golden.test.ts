// Records how scoped memory (ADR 0125) behaves today, before it moves into
// src/features/memory/ (feature modules phase 3). GOLDEN_RECORD=1 rewrites
// test/features/memory-golden.json (then run pnpm lint --write to format it);
// otherwise any difference fails. The adapter below is the only part later
// commits may change: it names where each entry point lives.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, it } from "vitest";
import { claudeSystemPrompt } from "../../src/adapters/claude/args.ts";
import { main } from "../../src/adapters/cli/main.ts";
import { FsAgent as Agent } from "../../src/adapters/definitions/agents.ts";
import { createApp } from "../../src/adapters/http/app.ts";
import { systemIds } from "../../src/adapters/system/ids.ts";
import { runTool } from "../../src/core/app/act.ts";
import { newEffectSink } from "../../src/core/app/chain/run.ts";
import { systemMessage } from "../../src/core/app/context.ts";
import { agentToolSpecs } from "../../src/core/app/tools.ts";
import { TurnRegistry } from "../../src/core/app/turns.ts";
import type {
  AgentSpec,
  Envelope,
  GateResult,
} from "../../src/core/domain/types.ts";
import { withTurnContext } from "../../src/features/context.ts";
import { writeTopic } from "../../src/features/memory/app/files.ts";
import { projectKey } from "../../src/features/memory/app/names.ts";
import type { Store } from "../../src/ports/store/store.ts";
import { ALLOW, ASK, DENY, World } from "../chain/world.ts";
import { systemClock } from "../clock.ts";
import { prolog } from "../prolog.ts";
import { golden, Masker } from "./golden.ts";

// --- adapter: where each entry point lives ---------------------------------
/** The spec with this turn's memory, as the runners build it. */
const forTurn = (
  spec: AgentSpec,
  store: Store,
  thread: string,
  memoryRoot: string,
): AgentSpec => withTurnContext(spec, store, thread, memoryRoot);
// ---------------------------------------------------------------------------

const BASE = "http://127.0.0.1:7777";
const MEMORY_TOOLS = ["remember", "recall", "forget"];
const check = golden(join(import.meta.dirname, "memory-golden.json"));
const WSP = "t_wsp00001"; // lead's working task in /r/a

let w: World;
let m: Masker;

/** Masks paths, times and ids, and names each trigger message `<msgN>`. */
function mask<T>(value: T): T {
  let text = JSON.stringify(m.mask(value));
  w.triggers.forEach((t, i) => {
    text = text.replaceAll(t.id, `<msg${i}>`);
  });
  // Approval request ids are random.
  text = text.replace(/\brequest [0-9a-f]{8}\b/g, "request <req>");
  return JSON.parse(text) as T;
}

/** Every file under the memory root, by relative path. */
function files(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    let entries: string[];
    try {
      entries = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of entries) {
      const path = join(dir, name);
      try {
        out[relative(w.memoryRoot, path)] = readFileSync(path, "utf8");
      } catch {
        walk(path);
      }
    }
  };
  walk(w.memoryRoot);
  return out;
}

const topic = (dir: string, name: string, notes: string[], always = false) =>
  writeTopic(
    dir,
    { name, description: `about ${name}`, always, modified: null, notes },
    new Date("2026-12-09T00:00:00.000Z"),
  );

beforeEach(() => {
  w = new World();
  m = new Masker(w.root);
  const mem = join(w.memoryRoot, "lead");
  topic(join(mem, "role"), "style", ["Keep it short. <!-- msg:x -->"], true);
  topic(join(mem, "role"), "testing", ["Use pnpm.", "Run pnpm check."]);
  projectKey(mem, "/r/a", { create: true });
  projectKey(mem, "/r/b", { create: true });
  topic(join(mem, "projects", "a"), "pipeline", ["Deploy on tag."]);
  topic(join(mem, "projects", "b"), "secret-b", ["Not for a."]);
  w.store.tasks.create({
    id: WSP,
    agent: "lead",
    requestedBy: "human",
    input: "Work on a",
    workspace: "/r/a",
  });
  w.store.tasks.setState(WSP, "working");
  // The old notes file, for `memory import`.
  mkdirSync(join(w.agentsDir, "writer", "memory"), { recursive: true });
  writeFileSync(
    join(w.agentsDir, "writer", "memory", "MEMORY.md"),
    "- old note <!-- msg:a -->\n",
  );
});
afterEach(() => w.cleanup());

const lead = () =>
  new Agent({ dir: join(w.agentsDir, "lead"), memoryRoot: w.memoryRoot });

type Step = [
  name: string,
  args: Record<string, unknown>,
  gate: GateResult,
  thread?: string,
];

const testing = { scope: "role", topic: "testing" };
const STEPS: Step[] = [
  ["remember", { scope: "role", topic: "build", note: "Use make." }, ALLOW],
  [
    "remember",
    { scope: "role", topic: "build", note: "Use make.", description: "Builds" },
    ALLOW,
  ],
  ["remember", { scope: "role", topic: "build", note: "Use make." }, ALLOW],
  ["remember", { ...testing, note: "x".repeat(301) }, ALLOW],
  ["remember", { ...testing, note: "Denied note." }, DENY],
  ["remember", { ...testing, note: "Use pnpm test." }, ALLOW],
  ["recall", testing, ALLOW],
  ["recall", { scope: "role", topic: "nope" }, ALLOW],
  ["forget", { ...testing, note: "pnpm" }, ALLOW],
  ["forget", { ...testing, note: "yarn" }, ALLOW],
  ["forget", { ...testing, note: "pnpm check" }, ASK],
  ["forget", { ...testing, note: "pnpm check" }, ALLOW],
  ["forget", { scope: "role", topic: "nope", note: "x" }, ALLOW],
  [
    "remember",
    { scope: "project", topic: "pipeline", note: "No project." },
    ALLOW,
  ],
  ["recall", { scope: "project", topic: "pipeline" }, ALLOW],
  [
    "remember",
    { scope: "project", topic: "pipeline", note: "Tag with v." },
    ALLOW,
    `task:${WSP}`,
  ],
  ["recall", { scope: "project", topic: "pipeline" }, ALLOW, `task:${WSP}`],
  ["remember", { scope: "role", topic: "Bad Name", note: "n" }, ALLOW],
  ["remember", { scope: "team", topic: "x", note: "n" }, ALLOW],
];

describe("memory golden (before feature modules phase 3)", () => {
  it("1. the prompt at load, for a turn with a workspace and without", () => {
    const spec = lead().load();
    check("prompt.load", mask(systemMessage(spec)));
    const withWsp = forTurn(spec, w.store, `task:${WSP}`, w.memoryRoot);
    check("prompt.turn.workspace", mask(systemMessage(withWsp)));
    const without = forTurn(spec, w.store, "t1", w.memoryRoot);
    check("prompt.turn.noWorkspace", mask(systemMessage(without)));
    check(
      "prompt.claude.workspace",
      mask(claudeSystemPrompt(withWsp, join(w.root, "worktree"))),
    );
  });

  it("2. pnpm cli memory", async () => {
    const run = async (args: string[]) => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await main(
        [
          ...args,
          "--db",
          join(w.root, "agents.db"),
          "--agents",
          w.agentsDir,
          "--memory",
          w.memoryRoot,
        ],
        { out: (l) => out.push(l), err: (l) => err.push(l) },
      );
      return mask({ code, out, err });
    };
    check("cli.list", await run(["memory"]));
    check("cli.agent", await run(["memory", "lead"]));
    check("cli.agent.json", await run(["memory", "lead", "--json"]));
    check("cli.missing", await run(["memory", "nobody"]));
    check("cli.tooMany", (await run(["memory", "a", "b"])).code);
    check("cli.import.dryRun", await run(["memory", "import", "--dry-run"]));
    check("cli.import.agent", (await run(["memory", "import", "x"])).code);
    check("cli.files", mask(files()));
  });

  it("3. GET /api/agents/:id", async () => {
    const app = createApp({
      ids: systemIds,
      clock: systemClock,
      store: w.store,
      agentsDir: w.agentsDir,
      token: "t",
      port: 7777,
      memoryRoot: w.memoryRoot,
      ...prolog(w.agentsDir),
    });
    const res = await app.request(`${BASE}/api/agents/lead`, {
      headers: { authorization: "Bearer t" },
    });
    const body = (await res.json()) as Record<string, unknown>;
    check("api.keys", Object.keys(body));
    check("api.definitionKeys", Object.keys(body.definition as object));
    check("api.memory", mask(body.memory));
  });

  it("4. the tools on the native path", async () => {
    const got: unknown[] = [];
    for (const [name, args, gate, thread] of STEPS) {
      const r = w.context(gate, thread ? { thread } : {});
      const sink = newEffectSink();
      const outcome = await runTool(
        { id: "c1", name, args },
        { ...r.ctx, effects: sink },
      );
      got.push({
        call: { name, args, gate: gate.rule, thread },
        content: outcome.content,
        decision: outcome.decision,
        gateActions: r.gateInputs.map((g) => g.action),
        audit: r.audit,
        effects: sink.effects,
        files: files(),
      });
    }
    check("native.steps", mask(got));
  });

  it("5. the tools on the agentbus path", async () => {
    const audit: Parameters<World["auditedStore"]>[0] = [];
    let result: GateResult = ALLOW;
    const gateActions: unknown[] = [];
    const turns = new TurnRegistry(systemIds);
    const app = createApp({
      ids: systemIds,
      clock: systemClock,
      store: w.auditedStore(audit),
      agentsDir: w.agentsDir,
      token: "page-token",
      port: 7777,
      turns,
      ...prolog(w.agentsDir),
      gate: async (input) => {
        gateActions.push(input.action);
        return result;
      },
    });
    const open = (trigger: Envelope) =>
      turns.open({ agent: lead(), message: trigger, workdir: w.root });
    const connect = async (token: string) => {
      const transport = new StreamableHTTPClientTransport(
        new URL(`${BASE}/mcp`),
        {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
          fetch: async (url, init) => app.request(String(url), init),
        },
      );
      const client = new Client({ name: "golden", version: "0" });
      await client.connect(transport);
      return client;
    };
    const plain = await connect(open(w.trigger("t1")).token);
    const inWsp = await connect(open(w.trigger(`task:${WSP}`)).token);

    const { tools } = await plain.listTools();
    check("agentbus.toolNames", tools.map((t) => t.name).sort());
    check(
      "agentbus.memoryTools",
      tools
        .filter((t) => MEMORY_TOOLS.includes(t.name))
        .sort((a, b) => a.name.localeCompare(b.name)),
    );

    const got: unknown[] = [];
    for (const [name, args, gate, thread] of STEPS) {
      result = gate;
      audit.length = 0;
      gateActions.length = 0;
      const client = thread ? inWsp : plain;
      const res = await client.callTool({ name, arguments: args });
      got.push({
        call: { name, args, gate: gate.rule, thread },
        content: res.content,
        isError: res.isError ?? false,
        gateActions: [...gateActions],
        audit: [...audit],
        files: files(),
      });
    }
    check("agentbus.steps", mask(got));
  });

  it("6. the native tool list", () => {
    const tools = agentToolSpecs(lead().load());
    check("native.toolNames", tools.map((t) => t.name).sort());
    check(
      "native.memoryTools",
      tools
        .filter((t) => MEMORY_TOOLS.includes(t.name))
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
  });
});
