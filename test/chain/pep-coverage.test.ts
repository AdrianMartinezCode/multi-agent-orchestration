// No side effect can skip a PEP (ADR 0128). Runtime: every bus tool, on the
// native path (`runTool`) and through the real agentbus MCP handler, then code
// and capability tools, the task API and the hook, with a gate that denies and
// one that allows. Static: effect writes only in allow-listed files.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, expect, it } from "vitest";
import type { CapabilitySession } from "../../src/adapters/capabilities/session.ts";
import { FsAgent as Agent } from "../../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../../src/adapters/definitions/definitions.ts";
import { handleAgentbus } from "../../src/adapters/mcp/server.ts";
import { EventBus } from "../../src/adapters/memory/event-bus.ts";
import { systemIds } from "../../src/adapters/system/ids.ts";
import { runTool } from "../../src/core/app/act.ts";
import { newEffectSink } from "../../src/core/app/chain/run.ts";
import {
  cancelTask,
  createTask,
  replyTask,
  type TaskServiceDeps,
} from "../../src/core/app/task-service.ts";
import { agentToolSpecs } from "../../src/core/app/tools.ts";
import { TurnRegistry } from "../../src/core/app/turns.ts";
import type { FeedbackSpec } from "../../src/features/feedback/app/field.ts";
import type { Gate, GateInput } from "../../src/ports/gate.ts";
import type { AgentTool } from "../../src/sdk/agent.ts";
import { systemClock } from "../clock.ts";
import { hostPorts } from "../ports.ts";
import { ALLOW, DENY, T, World } from "./world.ts";

const world = new World();
afterAll(() => world.cleanup());

const lead = `task:${T.lead}`;
const triage = `task:${T.triage}`;
/** Valid arguments and thread per tool, so each call reaches the gate. */
const CALLS: Record<string, [Record<string, unknown>, string]> = {
  send_message: [{ to: "builder", body: "hi" }, "t1"],
  ask_human: [{ question: "Which?" }, "t1"],
  remember: [{ scope: "role", topic: "build", note: "Use pnpm." }, "t1"],
  recall: [{ scope: "role", topic: "build" }, "t1"],
  forget: [{ scope: "role", topic: "build", note: "Use pnpm." }, "t1"],
  create_task: [{ agent: "writer", input: "Write it" }, lead],
  update_task: [{ state: "completed", message: "done" }, lead],
  reply_task: [{ task_id: T.child, message: "README.md" }, lead],
  cancel_task: [{ task_id: T.open }, lead],
  get_task: [{ task_id: T.child }, lead],
  list_tasks: [{}, lead],
  read_workflow: [{ workflow: "x" }, lead],
  get_plan: [{ workflow: "x" }, lead],
  set_plan: [{ workflow: "x", steps: [{ step: "build" }] }, lead],
  update_plan: [{ workflow: "x", step: "build", status: "done" }, lead],
  report_behaviour: [
    { target: "builder", kind: "bug", what: "It skipped the tests" },
    "t1",
  ],
  give_feedback: [{ task_id: T.child, rating: "good" }, lead],
  get_feedback: [{ feedback_id: world.feedback.id }, triage],
  list_feedback: [{}, triage],
  amend_memory: [
    {
      feedback_id: world.feedback.id,
      op: "remember",
      scope: "role",
      topic: "docs",
      note: "Add.",
      description: "Docs lessons",
    },
    triage,
  ],
  resolve_feedback: [
    { feedback_id: world.feedback.id, status: "resolved", summary: "Done." },
    triage,
  ],
};

const files = (dir: string) =>
  existsSync(dir) ? readdirSync(dir, { recursive: true }).sort() : [];
/** What a call could change outside the turn: memory, plans, the feedback. */
const stored = () => ({
  memory: files(world.memoryRoot),
  plan: world.store.plans.get(T.lead),
  feedback: world.store.feedback.get(world.feedback.id),
});
const lead_spec = world.context(ALLOW).ctx.spec;
const curator: FeedbackSpec = { ...lead_spec, handlesFeedback: true };
const names = agentToolSpecs(curator).map((t) => t.name);

it.each(names)("native %s: a denying gate leaves no effect", async (name) => {
  const [args, thread] = CALLS[name] ?? [{}, "t1"];
  const { ctx, gateInputs } = world.context(DENY, { thread });
  const effects = newEffectSink();
  const before = stored();
  const out = await runTool(
    { id: "c1", name, args },
    { ...ctx, path: "native", effects },
  );
  expect(out.content).toMatch(/^denied/);
  expect(out.decision?.decision).toBe("deny");
  expect(gateInputs).toHaveLength(1);
  expect(effects.effects).toEqual([]);
  expect(ctx.outgoing).toEqual([]);
  expect(ctx.questions).toEqual([]);
  expect(ctx.taskOps).toEqual([]);
  expect(stored()).toEqual(before);
});

/** One call through the agentbus MCP handler, as Claude Code makes it. */
async function viaAgentbus(
  name: string,
  args: Record<string, unknown>,
  thread: string,
) {
  const gateInputs: GateInput[] = [];
  const gate: Gate = async (input) => {
    gateInputs.push(input);
    return DENY;
  };
  const turn = new TurnRegistry(systemIds).open({
    agent: new Agent({
      dir: join(world.agentsDir, "lead"),
      memoryRoot: world.memoryRoot,
    }),
    message: world.trigger(thread),
    workdir: world.root,
  });
  const deps = {
    store: world.store,
    gate,
    events: new EventBus(),
    actionKey: hostPorts.actionKey,
    workspace: hostPorts.workspace,
    definitions: fsDefinitions(world.agentsDir),
    ids: hostPorts.ids,
    clock: systemClock,
  };
  const transport = new StreamableHTTPClientTransport(
    new URL("http://127.0.0.1/mcp"),
    {
      fetch: async (url, init) =>
        handleAgentbus(new Request(String(url), init), turn, deps),
    },
  );
  const client = new Client({ name: "test", version: "0" });
  await client.connect(transport);
  try {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { type: string; text: string }[])[0]?.text;
    return { text, turn, gateInputs };
  } finally {
    await client.close();
  }
}

it.each(names)("agentbus %s: a denying gate leaves no effect", async (name) => {
  const [args, thread] = CALLS[name] ?? [{}, "t1"];
  const before = stored();
  const { text, turn, gateInputs } = await viaAgentbus(name, args, thread);
  expect(text).toMatch(/^denied/);
  expect(gateInputs).toHaveLength(1);
  expect(turn.outgoing).toEqual([]);
  expect(turn.questions).toEqual([]);
  expect(turn.taskOps).toEqual([]);
  expect(turn.steps.at(-1)).toMatchObject({
    name,
    decision: { decision: "deny" },
  });
  expect(stored()).toEqual(before);
});

// Phase 1b: code and capability tools (native), the task API (external, http)
// and the Claude Code hook (hook, sdk).
const spies = () => {
  const ran: string[] = [];
  const tools = new Map<string, AgentTool>([
    [
      "greet",
      {
        name: "greet",
        run: async () => {
          ran.push("greet");
          return "hi";
        },
      } as unknown as AgentTool,
    ],
  ]);
  const capabilities = {
    has: (n: string) => n === "mcp__web__fetch",
    call: async (n: string) => {
      ran.push(n);
      return "page";
    },
  } as unknown as CapabilitySession;
  return { ran, tools, capabilities };
};

it.each([
  ["greet", DENY, [], []],
  ["mcp__web__fetch", DENY, [], []],
  ["greet", ALLOW, ["greet"], [{ kind: "custom_tool" }]],
  ["mcp__web__fetch", ALLOW, ["mcp__web__fetch"], [{ kind: "tool" }]],
] as const)("native %s, gate %o", async (name, gate, runs, effects) => {
  const { ran, tools, capabilities } = spies();
  const { ctx } = world.context(gate);
  const sink = newEffectSink();
  const out = await runTool(
    { id: "c1", name, args: {} },
    { ...ctx, tools, capabilities, effects: sink },
  );
  expect(out.decision?.decision).toBe(gate.decision);
  expect(ran).toEqual(runs);
  expect(sink.effects).toEqual(effects);
});

const taskCalls = {
  createTask: (deps: TaskServiceDeps) =>
    createTask(deps, "external:cli", { agent: "writer", input: "Write it" }),
  replyTask: (deps: TaskServiceDeps) =>
    replyTask(deps, "lead", T.child, "README.md"),
  cancelTask: (deps: TaskServiceDeps) => cancelTask(deps, "lead", T.open),
};
const allTasks = () => world.store.tasks.list({ limit: 10_000 });

it.each(
  (["external", "http"] as const).flatMap((path) =>
    (Object.keys(taskCalls) as (keyof typeof taskCalls)[]).map(
      (name) => [path, name] as const,
    ),
  ),
)("%s %s: a denying gate leaves no effect", async (path, name) => {
  const { deps } = world.taskDeps(DENY);
  const effects = newEffectSink();
  const before = allTasks();
  await expect(
    taskCalls[name]({ ...deps, path, effects }),
  ).rejects.toMatchObject({ code: "denied" });
  expect(effects.effects).toEqual([]);
  expect(allTasks()).toEqual(before);
});

it.each([
  ["external", "createTask", "create_task"],
  ["http", "replyTask", "reply_task"],
] as const)("%s %s: an allow records one effect", async (path, name, kind) => {
  const { deps } = world.taskDeps(ALLOW);
  const effects = newEffectSink();
  await taskCalls[name]({ ...deps, path, effects });
  expect(effects.effects).toEqual([{ kind }]);
});

it.each([
  ["hook", DENY, "deny", []],
  ["sdk", DENY, "deny", []],
  ["hook", ALLOW, "allow", [{ kind: "permission" }]],
  ["sdk", ALLOW, "allow", [{ kind: "permission" }]],
] as const)("%s, gate %o", async (path, gate, reply, effects) => {
  const r = await world.hook(gate, "Bash", { command: "ls" }, path);
  expect(r.reply.hookSpecificOutput.permissionDecision).toBe(reply);
  expect(r.effects.effects).toEqual(effects);
});

/** Where an effect may be written, each with why (ADR 0128); every entry must still match. */
const EFFECT_WRITERS: Record<string, string> = {
  "src/core/app/chain/": "the chain's execute steps",
  "src/core/app/code-tool.ts":
    "the code tool's handler, called by core:execute",
  "src/core/app/capability-tool.ts":
    "the capability tool's handler, called by core:execute",
  "src/core/app/task-service.ts":
    "apply, reached only from the gated effect thunk",
  "src/core/app/tasks.ts": "where applyTaskOps is defined",
  "src/core/app/commit.ts": "commits a turn's held effects",
  "src/features/tasks/app/execute.ts":
    "the task tools' effect, called only by core:execute",
  "src/features/evals/adapters/team-tools.ts":
    "propose_change's effect, run only after the human's grant (ADR 0162)",
  "src/features/evals/adapters/run-tool.ts":
    "tells the starter of a run, from the server, that its run ended; it moves no task and runs no tool (ADR 0168)",
  "src/features/evals/adapters/reports.ts":
    "report_behaviour's execute, run only after the gate allowed the call, creates the investigation task as the human (eval-lead takes tasks from the human only) (ADR 0173)",
  "src/features/plugins/app/unregister.ts":
    "plugins remove --force: the human's operator command cancels the plugin's tasks (ADR 0154)",
  "src/features/evals/adapters/labelling.ts":
    "the server's labelling dispatcher and the operator's command create eval-labeller's tasks; no agent asks for one, and the labeller accepts no caller's create_task (L2)",
};
const EFFECT_WRITE =
  /outgoing\.push\(|taskOps\.push\(|effects\.push\(|applyTaskOps\(|session\.call\(|tool\.run\(/;

it("effects are written only where the allow-list says", () => {
  const root = join(import.meta.dirname, "..", "..");
  const hits = new Set<string>();
  for (const rel of readdirSync(join(root, "src"), { recursive: true })) {
    const file = `src/${String(rel).replaceAll("\\", "/")}`;
    if (!file.endsWith(".ts")) continue;
    if (EFFECT_WRITE.test(readFileSync(join(root, file), "utf8"))) {
      hits.add(file);
    }
  }
  const entries = Object.keys(EFFECT_WRITERS);
  const unlisted = [...hits].filter(
    (f) => !entries.some((e) => (e.endsWith("/") ? f.startsWith(e) : f === e)),
  );
  expect(unlisted, "effect writes outside the allow-list").toEqual([]);
  const stale = entries.filter(
    (e) =>
      ![...hits].some((f) => (e.endsWith("/") ? f.startsWith(e) : f === e)),
  );
  expect(stale, "allow-list entries that match nothing").toEqual([]);
});

it("an allowed send_message records one effect", async () => {
  const { ctx } = world.context(ALLOW);
  const effects = newEffectSink();
  const args = { to: "builder", body: "hi" };
  await runTool({ id: "c1", name: "send_message", args }, { ...ctx, effects });
  expect(effects.effects).toEqual([{ kind: "send_message" }]);
});
