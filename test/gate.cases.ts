// Gate contract cases. Any gate implementation (the TypeScript rule table now,
// the Prolog gate in iteration 4) must pass all of them unchanged (ADR 0006).
import type { GateInput } from "../src/gate.ts";
import type { Action, AgentSpec, GateResult } from "../src/types.ts";

const spec = (id: string, canMessage: string[]): AgentSpec => ({
  id,
  name: id,
  route: "provider",
  model: "default",
  canMessage,
  bash: [],
  systemPrompt: "",
  memory: "",
  dir: `agents/${id}`,
});

const send = (to: string): Action => ({ kind: "send_message", to, body: "hi" });

export type GateCase = { name: string; input: GateInput; expected: GateResult };

export const GATE_CASES: GateCase[] = [
  {
    name: "agent may message an agent in its can_message",
    input: {
      agent: "planner",
      action: send("writer"),
      spec: spec("planner", ["writer"]),
    },
    expected: { decision: "allow", rule: "can_message/2" },
  },
  {
    name: "agent may not message an agent missing from can_message",
    input: {
      agent: "planner",
      action: send("writer"),
      spec: spec("planner", []),
    },
    expected: { decision: "deny", rule: "can_message/2" },
  },
  {
    name: "agent may not message itself unless listed",
    input: {
      agent: "planner",
      action: send("planner"),
      spec: spec("planner", ["writer"]),
    },
    expected: { decision: "deny", rule: "can_message/2" },
  },
  {
    name: "send without a spec is denied (no facts about the agent)",
    input: { agent: "planner", action: send("writer") },
    expected: { decision: "deny", rule: "can_message/2" },
  },
  {
    name: "agent may write to its own memory",
    input: {
      agent: "writer",
      action: { kind: "remember", note: "x" },
      spec: spec("writer", []),
    },
    expected: { decision: "allow", rule: "remember_own/1" },
  },
  {
    name: "human may message anyone",
    input: { agent: "human", action: send("writer") },
    expected: { decision: "allow", rule: "human_any/0" },
  },
  {
    name: "unknown action is denied by default",
    input: {
      agent: "writer",
      action: { kind: "run_bash", command: "ls" } as unknown as Action,
      spec: spec("writer", ["planner"]),
    },
    expected: { decision: "deny", rule: "default_deny/0" },
  },
];
