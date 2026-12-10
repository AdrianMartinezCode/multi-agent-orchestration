import type { FeatureAction } from "./features/types.ts";
import type {
  Action,
  AgentId,
  AgentSpec,
  GateResult,
  TeamId,
} from "./types.ts";

export type GateInput = {
  agent: AgentId | "human";
  /** A core action, or one a feature tool made (ADR 0128). */
  action: Action | FeatureAction;
  /** The acting agent's spec, read this turn. Absent for the human. */
  spec?: AgentSpec;
  /** Absolute path of the worktree a Claude Code turn runs in. */
  workdir?: string;
  /** The thread the action happens in, from the store (ADR 0035). */
  thread?: ThreadContext;
  /** Delegation facts for `create_task` and `turn` (ADR 0067). */
  task?: TaskFacts;
  /** The action came in as `team:<id>`; its target is already that team's lead (ADR 0096). */
  team?: TeamId;
};

/** What the delegation guards look at (ADR 0067). */
export type TaskFacts = {
  /** Length of the parent chain the caller acts from; 0 outside a task. */
  depth?: number;
  /** Agents and callers already in that chain. */
  chainAgents?: string[];
  /** The caller's tasks that are not final. */
  openTasks?: number;
  /** What the parent task has left to give, when it has a budget. */
  budgetLeft?: number;
  /** The task this turn belongs to has spent its budget. */
  overBudget?: boolean;
  /** How the task a reply_task, cancel_task or get_task names relates to the caller (ADR 0090). */
  relation?: "own" | "below" | "other";
};

export type ThreadContext = {
  id: string;
  /** Hops of the message being handled; a send from it has `hops + 1`. */
  hops: number;
  /** Turns already committed in the thread. */
  turns: number;
  /** The thread holds a message from an outside source (ADR 0039). */
  tainted?: boolean;
};

/**
 * The single place that decides what an agent may do (ADR 0004). The one
 * implementation is the Prolog gate in `src/prolog/gate.ts` (ADR 0034).
 */
export type Gate = (input: GateInput) => Promise<GateResult>;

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
