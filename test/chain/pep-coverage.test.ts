// No side effect can skip a PEP (ADR 0128). Runtime: every bus tool, on the
// native path (`runTool`) and through the real agentbus MCP handler, then code
// and capability tools, the task API and the hook, with a gate that denies and
// one that allows. Static: effect writes only in allow-listed files.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, expect, it } from "vitest";
import { handleAgentbus } from "../../src/adapters/in/mcp/turn/server.ts";
import type { CapabilitySession } from "../../src/adapters/out/capabilities/session.ts";
import { FsAgentFolderReader as Agent } from "../../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import { EventBus } from "../../src/adapters/out/memory/event-bus.ts";
import { systemIds } from "../../src/adapters/out/system/ids.ts";
import { OpenTurnRegistry } from "../../src/core/engine/open-turn.registry.ts";
import { possibleToolSpecs } from "../../src/core/engine/tool-call/bus-tools.ts";
import { runTool } from "../../src/core/engine/tool-call/run-tool.ts";
import { newEffectSink } from "../../src/core/engine/tool-call/tool-call-chain.ts";
import type { GateInput } from "../../src/core/gate/domain/model/gate-input.ts";
import type { ActionPolicy } from "../../src/core/gate/ports/out/action.policy.ts";
import { CancelTaskCommand } from "../../src/core/task/commands/cancel-task/cancel-task.command.ts";
import { CreateTaskCommand } from "../../src/core/task/commands/create-task/create-task.command.ts";
import { ReplyTaskCommand } from "../../src/core/task/commands/reply-task/reply-task.command.ts";
import type { FeedbackSpec } from "../../src/features/feedback/domain/model/handles-feedback.ts";
import type { TaskModule } from "../../src/main/task.module.ts";
import { toolCallModule } from "../../src/main/tool-call.module.ts";
import type { AgentTool } from "../../src/sdk/agent.ts";
import { systemClock } from "../clock.ts";
import { hostPorts } from "../ports.ts";
import { fsProject, projectDeps } from "../support/agents.ts";
import { approvalApi, featuresApi, taskApi } from "../support/tasks.ts";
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
  workflow: [{ action: "list" }, lead],
  finish_node: [{ outcome: "done" }, lead],
  channel: [{ action: "read" }, lead],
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
/** What a call could change outside the turn: memory, the feedback. */
const stored = () => ({
  memory: files(world.memoryRoot),
  feedback: world.store.feedback.get(world.feedback.id),
});
const lead_spec = world.context(ALLOW).ctx.spec;
const curator: FeedbackSpec = { ...lead_spec, handlesFeedback: true };
const names = possibleToolSpecs(curator).map((t) => t.name);
// What the gate stops is asked here, not which turn a tool is offered in.
const toolOffers = { isOffered: () => true };

it.each(names)("native %s: a denying gate leaves no effect", async (name) => {
  const [args, thread] = CALLS[name] ?? [{}, "t1"];
  const { ctx, gateInputs } = world.context(DENY, { thread });
  const effects = newEffectSink();
  const before = stored();
  const out = await runTool(
    { id: "c1", name, args },
    { ...ctx, toolOffers, path: "native", effects },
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
  const gate: ActionPolicy = {
    decide: async (input) => {
      gateInputs.push(input);
      return DENY;
    },
  };
  const turn = new OpenTurnRegistry(systemIds).open({
    agent: new Agent({
      dir: join(world.agentsDir, "lead"),
      memoryRoot: world.memoryRoot,
    }),
    message: world.trigger(thread),
    workdir: world.root,
  });
  const project = fsProject(world.agentsDir);
  const tasks = taskApi({
    store: world.store,
    gate,
    project,
    clock: systemClock,
    ...hostPorts,
  });
  const deps = {
    tasks,
    ...toolCallModule({
      auditLog: world.store,
      tasks,
      gate,
      events: new EventBus(),
      approvals: approvalApi({ store: world.store }),
      features: featuresApi({ store: world.store, project }),
      ...projectDeps(project),
      ids: hostPorts.ids,
      clock: systemClock,
      toolOffers,
    }),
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
  createTask: (tasks: TaskModule) =>
    tasks.createTask.execute(
      new CreateTaskCommand("external:cli", "writer", "Write it"),
    ),
  replyTask: (tasks: TaskModule) =>
    tasks.replyTask.execute(new ReplyTaskCommand("lead", T.child, "README.md")),
  cancelTask: (tasks: TaskModule) =>
    tasks.cancelTask.execute(new CancelTaskCommand("lead", T.open)),
};
const allTasks = () => world.store.tasks.list({ limit: 10_000 });

it.each(Object.keys(taskCalls) as (keyof typeof taskCalls)[])(
  "%s: a denying gate leaves no effect",
  async (name) => {
    const { deps, project } = world.taskDeps(DENY);
    const effects = newEffectSink();
    const before = allTasks();
    await expect(
      taskCalls[name](taskApi({ ...deps, project, effects })),
    ).rejects.toMatchObject({ kind: "denied" });
    expect(effects.effects).toEqual([]);
    expect(allTasks()).toEqual(before);
  },
);

it.each([
  ["createTask", "create_task"],
  ["replyTask", "reply_task"],
] as const)("%s: an allow records one effect", async (name, kind) => {
  const { deps, project } = world.taskDeps(ALLOW);
  const effects = newEffectSink();
  await taskCalls[name](taskApi({ ...deps, project, effects }));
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
  "src/core/engine/tool-call/": "the chain's execute steps",
  "src/core/engine/tool-call/run-code-tool.ts":
    "the code tool's handler, called by core:execute",
  "src/core/engine/tool-call/run-capability-tool.ts":
    "the capability tool's handler, called by core:execute",
  "src/core/engine/commit-turn/commit-turn.use-case.ts":
    "commits a turn's held effects",
  "src/core/task/commands/change-tasks/change-tasks.use-case.ts":
    "applies and announces; its callers are listed here too",
  "src/core/task/commands/create-task/create-task.use-case.ts":
    "after authorize-action resolves, which throws unless the gate allows",
  "src/core/task/commands/reply-task/reply-task.use-case.ts":
    "after authorize-action resolves, which throws unless the gate allows",
  "src/core/task/commands/cancel-task/cancel-task.use-case.ts":
    "after authorize-action resolves, which throws unless the gate allows",
  "src/core/engine/task-tools/execute-task.ts":
    "the task tools' effect, called only by core:execute",
  "src/features/evals/adapters/in/turn/proposal.tools.ts":
    "propose_change's effect, run only after the human's grant (ADR 0162)",
  "src/features/evals/commands/start-investigation/start-investigation.use-case.ts":
    "creates the investigation task as the human (eval-lead takes tasks from the human only), after the gate allowed report_behaviour or for the human's own report (ADR 0173)",
  "src/features/evals/commands/close-report/close-report.use-case.ts":
    "tells each agent that reported the verdict, after the gate allowed close_report (ADR 0173)",
  "src/features/evals/commands/tell-run-end/tell-run-end.use-case.ts":
    "tells the starter of a run, from the server, that its run ended; it moves no task and runs no tool (ADR 0168)",
  "src/features/plugins/commands/unregister-plugin/unregister-plugin.use-case.ts":
    "plugins remove --force cancels the plugin's tasks: the human's operator command, or a tool the gate already decided (ADR 0154)",
  "src/features/evals/commands/start-labelling-task/start-labelling-task.use-case.ts":
    "the server's labelling dispatcher and the operator's command create eval-labeller's tasks; no agent asks for one, and the labeller accepts no caller's create_task (L2)",
  "src/features/evals/commands/dispatch-labelling/dispatch-labelling.use-case.ts":
    "the server's labelling dispatcher cancels a labelling task that asked a question, which nobody can answer (L2)",
  "src/features/workflows/adapters/out/core/core-new-owner-task.gateway.ts":
    "creates, as the human, the task of the same agent that holds a run begun outside a task, only after the gate allowed workflow start, or the human approved it, in a turn that answers the human or a schedule (W7, decision 12)",
  "src/features/workflows/adapters/out/core/core-node-task.gateway.ts":
    "the engine of workflow runs creates a node's task only after the gate allowed it as the owner's create_task, or the human approved that one; it cancels and taints only tasks of its own runs and their owner (ADR 0221)",
  "src/features/workflows/adapters/out/core/core-step-question.gateway.ts":
    "the engine of workflow runs writes one task change, the quiet `input-required` on the task of a run's owner, so that its caller answers a `human` step of that run (ADR 0221, 0222)",
  "src/features/workflows/domain/model/engine-plan.ts":
    "pure: it lists what the engine is to send, and writes nothing (ADR 0221)",
};
const EFFECT_WRITE =
  /outgoing\.push\(|taskOps\.push\(|effects\.push\(|(?:applyTaskChanges|changeTasks)\s*\.execute\(|session\.call\(|tool\.run\(/;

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
