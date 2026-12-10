// No side effect can skip a PEP (ADR 0128), runtime part for phase 1a: every
// bus tool, on the native path (`runTool`) and through the real agentbus MCP
// handler, with a gate that denies.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, expect, it } from "vitest";
import { runTool } from "../../src/act.ts";
import { Agent } from "../../src/agent.ts";
import { handleAgentbus } from "../../src/agentbus/server.ts";
import { newEffectSink } from "../../src/chain/run.ts";
import { EventBus } from "../../src/events.ts";
import type { Gate, GateInput } from "../../src/gate.ts";
import { agentToolSpecs } from "../../src/tools.ts";
import { TurnRegistry } from "../../src/turns.ts";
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
const names = agentToolSpecs({ ...lead_spec, handlesFeedback: true }).map(
  (t) => t.name,
);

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
  const turn = new TurnRegistry().open({
    agent: new Agent({
      dir: join(world.agentsDir, "lead"),
      memoryRoot: world.memoryRoot,
    }),
    message: world.trigger(thread),
    workdir: world.root,
  });
  const deps = { store: world.store, gate, events: new EventBus() };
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

it("an allowed send_message records one effect", async () => {
  const { ctx } = world.context(ALLOW);
  const effects = newEffectSink();
  const args = { to: "builder", body: "hi" };
  await runTool({ id: "c1", name: "send_message", args }, { ...ctx, effects });
  expect(effects.effects).toEqual([{ kind: "send_message" }]);
});
