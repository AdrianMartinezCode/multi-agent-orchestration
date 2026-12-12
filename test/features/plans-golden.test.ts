// Records how the plan tools of adaptive workflows (ADR 0120) reach agents and
// the human today, before get_plan, set_plan, update_plan, migration v16,
// `pnpm cli plan` and GET /api/tasks/:id/plan move into a feature module
// (ADR 0136). GOLDEN_RECORD=1 rewrites test/features/plans-golden.json (then
// run pnpm format); otherwise any difference fails. Every entry point is
// reached through what stays: runTool, agentToolSpecs, the MCP endpoint, the
// CLI's main() and the HTTP app.
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import Database from "better-sqlite3";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, it } from "vitest";
import { main, usage } from "../../src/adapters/cli/main.ts";
import { FsAgent as Agent } from "../../src/adapters/definitions/agents.ts";
import { createApp } from "../../src/adapters/http/app.ts";
import { SqliteStore } from "../../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../../src/adapters/system/ids.ts";
import { runTool } from "../../src/core/app/act.ts";
import { agentToolSpecs } from "../../src/core/app/tools.ts";
import { TurnRegistry } from "../../src/core/app/turns.ts";
import type { GateInput } from "../../src/ports/gate.ts";
import type { AuditEntry } from "../../src/ports/store/audit.ts";
import { T, World } from "../chain/world.ts";
import { systemClock } from "../clock.ts";
import { prolog } from "../prolog.ts";
import { golden, Masker } from "./golden.ts";

const BASE = "http://127.0.0.1:7777";
const FIXTURES = join(import.meta.dirname, "..", "fixtures", "workflows");
const PLAN_TOOLS = ["get_plan", "set_plan", "update_plan"];
const BUS = "t_bus00001"; // lead's second run of x, for the agentbus path
const check = golden(join(import.meta.dirname, "plans-golden.json"));

let w: World;
let m: Masker;

function put(path: string, text: string) {
  const file = join(w.root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
}

/** Masks paths, times and ids, and names each trigger message `<msgN>`. */
function mask<T>(value: T): T {
  let text = JSON.stringify(m.mask(value));
  w.triggers.forEach((t, i) => {
    text = text.replaceAll(t.id, `<msg${i}>`);
  });
  return JSON.parse(text) as T;
}

beforeEach(() => {
  w = new World();
  m = new Masker(w.root);
  cpSync(join(FIXTURES, "seq"), join(w.root, "workflows", "seq"), {
    recursive: true,
  });
  // An agent with workflows, none adaptive; writer has no workflows at all.
  put(
    "agents/owner/agent.md",
    "---\nmodel: default\nworkflows: [seq]\n---\nYou are owner.\n",
  );
  put(
    "agents/architect/agent.md",
    "---\nmodel: default\n---\nYou are architect.\n",
  );
  w.store.tasks.create({
    id: BUS,
    agent: "lead",
    requestedBy: "human",
    input: "Workflow: x\n\nAdd a metrics endpoint",
  });
  w.store.tasks.setState(BUS, "working");
});
afterEach(() => w.cleanup());

const load = (id: string) =>
  new Agent({ dir: join(w.agentsDir, id), memoryRoot: w.memoryRoot }).load();

const PLAN = {
  workflow: "x",
  size: "small",
  rationale: "One endpoint and its test.",
  risks: ["the route clashes"],
  steps: [
    { id: "build", template: "build", title: "Add the endpoint" },
    {
      id: "review",
      template: "review",
      title: "Review it",
      depends_on: ["build"],
      acceptance: ["no findings"],
    },
  ],
};

const step = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  template: "build",
  title: `Step ${id}`,
  ...extra,
});

/** Calls in order on lead's run of x, then the denied and bad ones. */
const STEPS: [string, string, Record<string, unknown>][] = [
  ["lead", "get_plan", { workflow: "x" }],
  ["lead", "update_plan", { workflow: "x", step: "build", status: "done" }],
  ["lead", "set_plan", { ...PLAN, steps: [step("a", { template: "deploy" })] }],
  ["lead", "set_plan", { ...PLAN, steps: [step("a", { agent: "ghost" })] }],
  [
    "lead",
    "set_plan",
    { ...PLAN, steps: [step("a", { depends_on: ["nope"] })] },
  ],
  [
    "lead",
    "set_plan",
    {
      ...PLAN,
      steps: [
        step("a", { depends_on: ["b"] }),
        step("b", { depends_on: ["a"] }),
      ],
    },
  ],
  [
    "lead",
    "set_plan",
    { ...PLAN, steps: ["a", "b", "c", "d"].map((id) => step(id)) },
  ],
  ["lead", "set_plan", { ...PLAN, size: "huge" }],
  [
    "lead",
    "set_plan",
    {
      ...PLAN,
      size: "huge",
      steps: [
        step("a", { template: "deploy", agent: "ghost", depends_on: ["b"] }),
        step("b", { depends_on: ["a", "nope"] }),
        step("c"),
        step("d"),
      ],
    },
  ],
  ["lead", "set_plan", { ...PLAN, size: 3, steps: "none" }],
  ["lead", "set_plan", PLAN],
  ["lead", "set_plan", PLAN],
  ["lead", "update_plan", { workflow: "x", step: "build", status: "running" }],
  ["lead", "update_plan", { workflow: "x", approval: "approved", note: "Go" }],
  [
    "lead",
    "update_plan",
    { workflow: "x", approval: "approved", step: "build" },
  ],
  ["lead", "update_plan", { workflow: "x", approval: "maybe" }],
  ["lead", "update_plan", { workflow: "x", step: "ghost", status: "done" }],
  ["lead", "update_plan", { workflow: "x", step: "build", status: "finished" }],
  [
    "lead",
    "update_plan",
    { workflow: "x", step: "build", status: "done", note: "Built" },
  ],
  ["lead", "set_plan", { ...PLAN, rationale: "Also docs." }],
  [
    "lead",
    "set_plan",
    { ...PLAN, rationale: "Also docs.", reason: "Docs too" },
  ],
  ["lead", "update_plan", { workflow: "x", approval: "rejected" }],
  ["lead", "get_plan", { workflow: "x" }],
  ["lead", "get_plan", { workflow: "x", task_id: T.other }],
  ["planner", "get_plan", { workflow: "x" }],
  ["lead", "get_plan", {}],
  ["lead", "get_plan", { workflow: " " }],
  ["lead", "get_plan", { workflow: "x", task_id: "" }],
  ["lead", "set_plan", { ...PLAN, workflow: "seq" }],
  ["owner", "set_plan", { ...PLAN, workflow: "seq" }],
  ["writer", "set_plan", PLAN],
];

/** One plan tool call on the native path, with the real gate. */
async function native(
  agent: string,
  name: string,
  args: Record<string, unknown>,
  thread = `task:${T.lead}`,
) {
  const { gate } = prolog(w.agentsDir);
  const r = w.context(
    { decision: "allow", rule: "unused/0" },
    { agent, thread },
  );
  const inputs: GateInput[] = [];
  const ctx = {
    ...r.ctx,
    gate: async (input: GateInput) => {
      inputs.push(input);
      return gate(input);
    },
  };
  const outcome = await runTool({ id: "c1", name, args }, ctx);
  return {
    content: outcome.content,
    decision: outcome.decision,
    gateActions: inputs.map((g) => g.action),
    audit: r.audit,
    outgoing: r.ctx.outgoing,
    taskOps: r.ctx.taskOps,
  };
}

/** The stored plan and its events, as the tools left them. */
function stored(taskId: string) {
  return {
    plan: w.store.plans.get(taskId),
    events: w.store.tasks
      .events(taskId)
      .filter((e) => e.type === "plan.updated"),
  };
}

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(
    [...args, "--db", join(w.root, "agents.db"), "--agents", w.agentsDir],
    { out: (l) => out.push(l), err: (l) => err.push(l) },
  );
  return mask({ code, out, err });
}

function app(): Hono {
  return createApp({
    ids: systemIds,
    clock: systemClock,
    store: w.store,
    agentsDir: w.agentsDir,
    token: "page-token",
    port: 7777,
    ...prolog(w.agentsDir),
  });
}

async function http(hono: Hono, path: string) {
  const res = await hono.request(`${BASE}${path}`, {
    headers: { authorization: "Bearer page-token" },
  });
  return mask({ status: res.status, body: await res.json() });
}

/** Lead's run of x with a stored, approved and revised plan. */
async function planned() {
  await native("lead", "set_plan", PLAN);
  await native("lead", "update_plan", { workflow: "x", approval: "approved" });
  await native("lead", "update_plan", {
    workflow: "x",
    step: "build",
    status: "done",
  });
  await native("lead", "set_plan", {
    ...PLAN,
    rationale: "Also docs.",
    reason: "Docs too",
  });
}

describe("plans golden (before plans become a feature module)", () => {
  it("1. the plan tools on the native path", async () => {
    const got: unknown[] = [];
    for (const [agent, name, args] of STEPS) {
      got.push({
        call: { agent, name, args },
        ...(await native(agent, name, args)),
      });
    }
    check("native.steps", mask(got));
    check("native.stored", mask(stored(T.lead)));
  });

  it("2. the planner plans its caller's run", async () => {
    w.store.tasks.create({
      id: "t_plan0001",
      agent: "planner",
      requestedBy: "lead",
      input: "Plan it",
      parentTaskId: T.lead,
      replyThread: `task:${T.lead}`,
    });
    w.store.tasks.setState("t_plan0001", "working");
    const thread = "task:t_plan0001";
    check(
      "native.planner",
      mask([
        await native("planner", "set_plan", PLAN, thread),
        await native(
          "planner",
          "get_plan",
          { workflow: "x", task_id: T.lead },
          thread,
        ),
        await native(
          "planner",
          "get_plan",
          { workflow: "x", task_id: T.other },
          thread,
        ),
        await native("lead", "get_plan", { workflow: "x" }, "t1"),
      ]),
    );
  });

  it("3. who is offered the plan tools, and the tool order", () => {
    for (const id of ["lead", "planner", "builder", "owner", "writer"]) {
      const spec = load(id);
      check(`tools.${id}`, {
        workflows: (spec.workflows ?? []).map((wf) => `${wf.name}:${wf.kind}`),
        tools: agentToolSpecs(spec).map((t) => t.name),
      });
    }
    check(
      "tools.specs",
      agentToolSpecs(load("lead")).filter((t) => PLAN_TOOLS.includes(t.name)),
    );
  });

  it("4. the plan tools on the agentbus path", async () => {
    const audit: AuditEntry[] = [];
    const gateActions: unknown[] = [];
    const turns = new TurnRegistry(systemIds);
    const rules = prolog(w.agentsDir);
    const hono = createApp({
      ids: systemIds,
      clock: systemClock,
      store: w.auditedStore(audit),
      agentsDir: w.agentsDir,
      token: "page-token",
      port: 7777,
      turns,
      ...rules,
      gate: async (input) => {
        gateActions.push(input.action);
        return rules.gate(input);
      },
    });
    const connect = async (agent: string, thread: string) => {
      const { token } = turns.open({
        agent: new Agent({
          dir: join(w.agentsDir, agent),
          memoryRoot: w.memoryRoot,
        }),
        message: w.trigger(thread, agent),
        workdir: w.root,
      });
      const transport = new StreamableHTTPClientTransport(
        new URL(`${BASE}/mcp`),
        {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
          fetch: async (url, init) => hono.request(String(url), init),
        },
      );
      const client = new Client({ name: "golden", version: "0" });
      await client.connect(transport);
      return client;
    };
    const lead = await connect("lead", `task:${BUS}`);
    const writer = await connect("writer", "t1");
    const names = async (c: Client) =>
      (await c.listTools()).tools.map((t) => t.name);
    check("agentbus.toolNames", {
      lead: await names(lead),
      writer: await names(writer),
    });
    const calls: [Client, string, string, Record<string, unknown>][] = [
      [lead, "lead", "get_plan", { workflow: "x" }],
      [lead, "lead", "set_plan", { ...PLAN, size: "huge" }],
      [lead, "lead", "set_plan", PLAN],
      [lead, "lead", "update_plan", { workflow: "x", approval: "approved" }],
      [
        lead,
        "lead",
        "update_plan",
        { workflow: "x", step: "build", status: "done" },
      ],
      [
        lead,
        "lead",
        "set_plan",
        { ...PLAN, rationale: "More.", reason: "Grew" },
      ],
      [lead, "lead", "update_plan", { workflow: "x", approval: "rejected" }],
      [lead, "lead", "get_plan", { workflow: "x" }],
      [lead, "lead", "get_plan", { workflow: "x", task_id: "" }],
      [lead, "lead", "set_plan", { ...PLAN, workflow: "seq" }],
      [writer, "writer", "set_plan", PLAN],
    ];
    const got: unknown[] = [];
    for (const [client, agent, name, args] of calls) {
      audit.length = 0;
      gateActions.length = 0;
      const res = await client.callTool({ name, arguments: args });
      got.push({
        call: { agent, name, args },
        content: res.content,
        isError: res.isError ?? false,
        gateActions: [...gateActions],
        audit: [...audit],
      });
    }
    check("agentbus.steps", mask(got));
    check("agentbus.stored", mask(stored(BUS)));
  });

  it("5. pnpm cli plan, with and without --json", async () => {
    check("cli.usage", usage());
    await planned();
    check("cli.good", {
      text: await cli("plan", T.lead),
      json: await cli("plan", T.lead, "--json"),
    });
    check("cli.none", {
      unknown: await cli("plan", "t_nope0001"),
      unknownJson: await cli("plan", T.other, "--json"),
      missing: await cli("plan"),
    });
    put(
      "workflows/x/WORKFLOW.md",
      "---\nname: other\ndescription: d\n---\nBody.\n",
    );
    check("cli.broken", await cli("plan", T.lead));
  });

  it("6. GET /api/tasks/:id/plan", async () => {
    await planned();
    const hono = app();
    check("api.plan", await http(hono, `/api/tasks/${T.lead}/plan`));
    check("api.none", await http(hono, `/api/tasks/${T.other}/plan`));
    check("api.unknown", await http(hono, "/api/tasks/t_nope0001/plan"));
    put(
      "workflows/x/WORKFLOW.md",
      "---\nname: other\ndescription: d\n---\nBody.\n",
    );
    check("api.broken", await http(hono, `/api/tasks/${T.lead}/plan`));
    const res = await hono.request(`${BASE}/api/tasks/${T.lead}/plan`);
    check("api.unauthorized", { status: res.status, body: await res.json() });
  });

  it("7. the schema: user_version and the plan tables, by name", () => {
    const file = join(w.root, "fresh.db");
    new SqliteStore(file).close();
    const db = new Database(file, { readonly: true });
    try {
      check("schema.userVersion", db.pragma("user_version", { simple: true }));
      check(
        "schema.plans",
        db
          .prepare(
            "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE tbl_name IN ('plans', 'plan_revisions', 'plan_steps') ORDER BY name",
          )
          .all(),
      );
    } finally {
      db.close();
    }
  });
});
