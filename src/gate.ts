import { CODE_RULES } from "./code-rules.ts";
import type { Action, AgentId, AgentSpec, GateResult } from "./types.ts";

export type GateInput = {
  agent: AgentId | "human";
  action: Action;
  /** The acting agent's spec, read this turn. Absent for the human. */
  spec?: AgentSpec;
  /** Absolute path of the worktree a Claude Code turn runs in. */
  workdir?: string;
};

/**
 * The single place that decides what an agent may do (ADR 0004).
 * Async so the Prolog gate (iteration 4) can replace it without changing callers.
 */
export type Gate = (input: GateInput) => Promise<GateResult>;

export type Rule = {
  /** Named like the future Prolog predicate, `name/arity`. */
  name: string;
  /** Returns a decision when the rule applies, or null to fall through. */
  decide: (input: GateInput) => GateResult["decision"] | null;
};

/** Ordered: the first rule that returns a decision wins. */
const RULES: Rule[] = [
  {
    name: "human_any/0",
    decide: ({ agent }) => (agent === "human" ? "allow" : null),
  },
  {
    name: "can_message/2",
    decide: ({ action, spec }) => {
      if (action.kind !== "send_message") return null;
      return spec?.canMessage.includes(action.to) ? "allow" : "deny";
    },
  },
  {
    name: "remember_own/1",
    decide: ({ action }) => (action.kind === "remember" ? "allow" : null),
  },
  ...CODE_RULES,
];

const DEFAULT: GateResult = { decision: "deny", rule: "default_deny/0" };

/** Pure: no I/O. Recording the decision is the caller's job. */
export const gate: Gate = async (input) => {
  for (const rule of RULES) {
    const decision = rule.decide(input);
    if (decision) return { decision, rule: rule.name };
  }
  return DEFAULT;
};

/** "can_message/2" → "can_message". */
export function ruleName(rule: string): string {
  return rule.replace(/\/\d+$/, "");
}

/** Text shown in `log` and returned to the model, e.g. "denied by can_message". */
export function describeDecision(result: GateResult): string {
  const verb = {
    allow: "allowed",
    deny: "denied",
    ask: "needs approval",
  }[result.decision];
  return `${verb} by ${ruleName(result.rule)}`;
}
