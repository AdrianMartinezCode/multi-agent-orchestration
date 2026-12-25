// Golden equivalence for `runTool` (ADR 0128): recorded from the code before the
// chain refactor, and it must match after every later phase. Re-record it
// (GOLDEN_RECORD=1) only on a deliberate behaviour change; without the flag a
// missing `golden.json` fails the test.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { decideApproval } from "../../src/core/app/approvals.ts";
import type { GateResult } from "../../src/core/domain/types.ts";
import { setNoteReviewer } from "../../src/features/feedback/app/review-step.ts";
import { ALLOW, ASK, DENY, GRANTED, T, World } from "./world.ts";

type Case = [
  name: string,
  args: Record<string, unknown>,
  gate: GateResult,
  thread?: string | undefined,
  agent?: string | undefined,
  /** Runs just before the call. */
  before?: () => void,
];

// The recorded calls have no note review, and never the real `claude` (ADR 0184).
setNoteReviewer(null);
const world = new World();
afterAll(() => world.cleanup());
const file = join(import.meta.dirname, "golden.json");

/** The approval request the last `ask` answer named. */
let lastRequest = "";
const approveLast = () => {
  decideApproval({ store: world.store }, lastRequest, true);
};

const lead = `task:${T.lead}`;
const triage = `task:${T.triage}`;
const fb = world.feedback.id;
const steps = [
  { id: "build", template: "build", title: "Build it" },
  {
    id: "review",
    template: "review",
    title: "Review it",
    depends_on: ["build"],
  },
];
const plan = {
  workflow: "x",
  size: "small",
  rationale: "Small change.",
  steps,
};
const done = { workflow: "x", step: "build", status: "done" };
const lesson = {
  feedback_id: fb,
  op: "remember",
  scope: "role",
  topic: "docs",
  note: "Add an install section.",
};
const applied = {
  feedback_id: fb,
  status: "applied",
  summary: "Added a note.",
};
const testing = { scope: "role", topic: "testing", note: "Run pnpm check." };
const CASES: Case[] = [
  ["send_message", { to: "builder", body: "hi" }, ALLOW],
  ["send_message", { to: "builder", body: "hi" }, DENY],
  ["send_message", { to: "builder", body: "hi" }, ASK],
  // No grant yet: `settle` turns it back into `ask`.
  ["send_message", { to: "builder", body: "hi" }, GRANTED],
  // The human approves; the grant is used once, then it is gone.
  [
    "send_message",
    { to: "builder", body: "hi" },
    GRANTED,
    undefined,
    undefined,
    approveLast,
  ],
  ["send_message", { to: "builder", body: "hi" }, GRANTED],
  ["send_message", { to: "team:docs", body: "hi" }, ALLOW],
  ["send_message", { to: "team:nope", body: "hi" }, ALLOW],
  ["send_message", { to: "", body: "hi" }, ALLOW],
  ["ask_human", { question: "Which?", options: ["a", "b"] }, ALLOW],
  ["ask_human", { question: "Which?", multiple: true }, DENY],
  ["ask_human", { question: "" }, ALLOW],
  ["remember", { scope: "role", topic: "build", note: "Use pnpm." }, ALLOW],
  ["remember", { scope: "role", topic: "build", note: "Use pnpm." }, ALLOW],
  ["remember", { scope: "role", topic: "build", note: "Other." }, DENY],
  ["recall", { scope: "role", topic: "build" }, ALLOW],
  ["forget", { scope: "role", topic: "build", note: "Use pnpm." }, ASK],
  ["forget", { scope: "role", topic: "build", note: "Use pnpm." }, ALLOW],
  ["remember", { ...testing, description: "How to test" }, ALLOW],
  ["remember", testing, ALLOW],
  [
    "remember",
    {
      scope: "project",
      topic: "testing",
      note: "Use vitest.",
      description: "Tests",
    },
    ALLOW,
    lead,
  ],
  ["recall", { scope: "role", topic: "testing" }, ALLOW],
  ["forget", { scope: "role", topic: "testing", note: "pnpm check" }, ALLOW],
  ["create_task", { agent: "writer", input: "Write it" }, ALLOW, lead],
  ["create_task", { agent: "writer", input: "Write it" }, DENY, lead],
  ["create_task", { agent: "team:docs", input: "Docs" }, ASK, lead],
  ["create_task", { agent: "writer", input: "x", workspace: "/nope" }, ALLOW],
  ["create_task", { agent: "writer" }, ALLOW],
  ["update_task", { state: "completed", message: "done" }, ALLOW, lead],
  ["update_task", { state: "completed", message: "done" }, DENY, lead],
  ["update_task", { state: "completed", message: "done" }, ALLOW],
  ["reply_task", { task_id: T.child, message: "README.md" }, ALLOW, lead],
  ["reply_task", { task_id: T.child, message: "README.md" }, DENY, lead],
  ["reply_task", { task_id: T.other, message: "hi" }, ALLOW, lead],
  ["cancel_task", { task_id: T.open }, ALLOW, lead],
  ["cancel_task", { task_id: T.other }, DENY, lead],
  ["cancel_task", { task_id: "t_missing1" }, ALLOW, lead],
  ["get_task", { task_id: T.child }, ALLOW, lead],
  ["get_task", { task_id: T.child }, DENY, lead],
  ["get_task", { task_id: "t_missing1" }, ALLOW, lead],
  ["list_tasks", {}, ALLOW, lead],
  ["list_tasks", { all: true, open_only: true }, ALLOW],
  ["list_tasks", { all: "yes" }, ALLOW],
  ["read_workflow", { workflow: "x" }, ALLOW, lead],
  ["read_workflow", { workflow: "x", file: "build.md" }, DENY, lead],
  ["get_plan", {}, ALLOW, lead],
  ["set_plan", { steps: [{ step: "build" }], size: "small" }, ALLOW, lead],
  ["update_plan", { step: "build", status: "done" }, ASK, lead],
  ["give_feedback", { task_id: T.rated, rating: "good" }, ALLOW, triage],
  ["amend_memory", { agent: "writer", note: "Add install." }, ALLOW, triage],
  ["amend_memory", { agent: "writer", note: "Add install." }, DENY, triage],
  ["resolve_feedback", { status: "resolved" }, ALLOW, triage],
  // Valid plan calls on the adaptive workflow `x`.
  ["get_plan", { workflow: "x" }, ALLOW, lead],
  ["set_plan", plan, DENY, lead],
  ["set_plan", plan, ALLOW, lead],
  ["set_plan", plan, ALLOW, lead],
  ["update_plan", { workflow: "x", approval: "approved" }, ALLOW, lead],
  ["update_plan", done, ASK, lead],
  ["update_plan", done, ALLOW, lead],
  ["get_plan", { workflow: "x" }, ALLOW, lead],
  ["get_plan", { workflow: "x" }, ALLOW],
  // Valid feedback calls on the feedback the triage task handles.
  ["get_feedback", { feedback_id: fb }, ALLOW, triage],
  ["get_feedback", { feedback_id: fb }, DENY, triage],
  ["list_feedback", {}, ALLOW, triage],
  ["get_feedback", { feedback_id: fb }, ALLOW, lead],
  ["amend_memory", { ...lesson, description: "Docs lessons" }, DENY, triage],
  ["amend_memory", { ...lesson, description: "Docs lessons" }, ALLOW, triage],
  ["amend_memory", lesson, ALLOW, triage],
  ["resolve_feedback", applied, DENY, triage],
  ["resolve_feedback", applied, ALLOW, triage],
  [
    "resolve_feedback",
    { feedback_id: fb, status: "dismissed", summary: "Again." },
    ALLOW,
    triage,
  ],
  ["no_such_tool", {}, ALLOW],
];

/** Strips what changes between runs: temp paths, generated ids, times. */
function normalise(value: unknown): unknown {
  let text = JSON.stringify(value)
    .replaceAll(world.root, "<root>")
    .replaceAll(fb, "<fb>");
  world.triggers.forEach((m, i) => {
    text = text.replaceAll(m.id, `<msg${i}>`);
  });
  text = text
    .replace(/\d{4}-\d\d-\d\d[T ][\d:.]+Z?/g, "<time>")
    .replace(/"(\w*[aA]t|ts|time)":\d{9,}/g, '"$1":"<time>"')
    .replace(/\bt_[0-9a-f]{8}\b/g, "<task>")
    .replace(/\b[0-9a-f]{8}\b/g, "<hex>");
  return JSON.parse(text);
}

it("runTool matches the golden record for every case", async () => {
  const got: unknown[] = [];
  for (const [name, args, gate, thread, agent, before] of CASES) {
    before?.();
    const r = await world.call(name, args, gate, {
      ...(thread && { thread }),
      ...(agent && { agent }),
    });
    const asked = /request (\w+)/.exec(r.outcome.content);
    if (asked?.[1]) lastRequest = asked[1];
    got.push({
      call: { name, args, gate: gate.rule, thread },
      content: r.outcome.content,
      decision: r.outcome.decision,
      audit: r.audit,
      outgoing: r.ctx.outgoing,
      questions: r.ctx.questions,
      taskOps: r.ctx.taskOps,
      gateCalls: r.gateInputs.length,
    });
  }
  const actual = normalise(got);
  if (process.env.GOLDEN_RECORD === "1") {
    writeFileSync(file, `${JSON.stringify(actual, null, 2)}\n`);
  }
  expect(
    existsSync(file),
    "golden.json is missing; record it from the pre-chain code with GOLDEN_RECORD=1",
  ).toBe(true);
  expect(actual).toEqual(JSON.parse(readFileSync(file, "utf8")));
});
