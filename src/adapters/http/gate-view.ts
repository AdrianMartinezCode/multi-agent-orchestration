// What the gate pages read (ADR 0149): the decision as the page sees it, and
// the filter of the decisions list, checked.

import type { Decision } from "../../contract/gate.ts";
import type { GateDecision, GateLayer } from "../../core/domain/gate.ts";
import type {
  GateDecisionFilter,
  GateDecisionRow,
} from "../../ports/store/gate.ts";

export const DEFAULT_PAGE = 50;
export const MAX_PAGE = 200;

const DECISIONS: readonly GateDecision[] = ["allow", "ask", "deny"];
const LAYERS: readonly GateLayer[] = [
  "decide_rule",
  "team",
  "agent",
  "taint",
  "grant",
  "error",
];

export function toDecision(r: GateDecisionRow): Decision {
  return {
    id: r.id,
    at: r.at,
    agent: r.agent,
    threadId: r.threadId,
    messageId: r.messageId,
    actionKind: r.kind,
    action: r.term ?? r.kind,
    decision: r.decision,
    rule: r.rule,
    base: r.base,
    layer: r.layer,
    facts: r.facts,
    rulesVersion: r.rulesVersion,
    traced: r.traceId !== null,
  };
}

/** A whole number from `min`, or undefined for text that is not one. */
export function wholeNumber(text: string, min = 1): number | undefined {
  const n = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(n) && n >= min
    ? n
    : undefined;
}

/** The decisions filter from query values, or the message of what is wrong. */
export function parseDecisionFilter(
  get: (name: string) => string | undefined,
): GateDecisionFilter | string {
  const filter: GateDecisionFilter = { limit: DEFAULT_PAGE };
  const agent = get("agent");
  if (agent) filter.agent = agent;
  const thread = get("thread");
  if (thread) filter.thread = thread;
  const rule = get("rule");
  if (rule) filter.rule = rule;
  const decision = get("decision");
  if (decision) {
    const list = decision.split(",");
    if (!list.every((d) => DECISIONS.includes(d as GateDecision))) {
      return `decision must be a comma list of ${DECISIONS.join(", ")}`;
    }
    filter.decisions = list as GateDecision[];
  }
  const layer = get("layer");
  if (layer) {
    if (!LAYERS.includes(layer as GateLayer)) {
      return `layer must be one of ${LAYERS.join(", ")}`;
    }
    filter.layer = layer as GateLayer;
  }
  const before = get("before");
  if (before !== undefined) {
    const n = wholeNumber(before);
    if (n === undefined) return "before must be a decision id";
    filter.before = n;
  }
  const limit = get("limit");
  if (limit !== undefined) {
    const n = wholeNumber(limit);
    if (n === undefined || n > MAX_PAGE) {
      return `limit must be a whole number from 1 to ${MAX_PAGE}`;
    }
    filter.limit = n;
  }
  return filter;
}
