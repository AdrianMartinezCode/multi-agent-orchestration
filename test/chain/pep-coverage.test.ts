// No side effect can skip a PEP (ADR 0128), runtime part for phase 1a: every
// bus tool, on the native and agentbus paths, with a gate that denies.
import { existsSync, readdirSync } from "node:fs";
import { afterAll, expect, it } from "vitest";
import { runTool } from "../../src/act.ts";
import { newEffectSink } from "../../src/chain/run.ts";
import type { ToolPath } from "../../src/chain/types.ts";
import { agentToolSpecs } from "../../src/tools.ts";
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
    },
    triage,
  ],
  resolve_feedback: [
    { feedback_id: world.feedback.id, status: "resolved" },
    triage,
  ],
};

const files = (dir: string) =>
  existsSync(dir) ? readdirSync(dir, { recursive: true }).sort() : [];
const lead_spec = world.context(ALLOW).ctx.spec;
const names = agentToolSpecs({ ...lead_spec, handlesFeedback: true }).map(
  (t) => t.name,
);
const cases = (["native", "agentbus"] as ToolPath[]).flatMap((path) =>
  names.map((name) => [path, name] as const),
);

it.each(cases)("%s %s: a denying gate leaves no effect", async (path, name) => {
  const [args, thread] = CALLS[name] ?? [{}, "t1"];
  const { ctx, gateInputs } = world.context(DENY, { thread });
  const effects = newEffectSink();
  const memory = files(world.memoryRoot);
  const out = await runTool(
    { id: "c1", name, args },
    { ...ctx, path, effects },
  );
  expect(out.content).toMatch(/^denied/);
  expect(out.decision?.decision).toBe("deny");
  expect(gateInputs).toHaveLength(1);
  expect(effects.effects).toEqual([]);
  expect(ctx.outgoing).toEqual([]);
  expect(ctx.questions).toEqual([]);
  expect(ctx.taskOps).toEqual([]);
  expect(files(world.memoryRoot)).toEqual(memory);
});

it("an allowed send_message records one effect", async () => {
  const { ctx } = world.context(ALLOW);
  const effects = newEffectSink();
  const args = { to: "builder", body: "hi" };
  await runTool({ id: "c1", name: "send_message", args }, { ...ctx, effects });
  expect(effects.effects).toEqual([{ kind: "send_message" }]);
});
