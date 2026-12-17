import type { GateDecision, GateLayer } from "../../core/domain/gate.ts";

/** One audited gate decision as stored; older rows lack the detail columns. */
export type GateDecisionRow = {
  id: number;
  at: string;
  agent: string;
  threadId: string | null;
  messageId: string | null;
  kind: string;
  /** The action as a `writeq` term; null for rows from before it was kept. */
  term: string | null;
  decision: GateDecision;
  rule: string;
  base: { decision: GateDecision; rule: string } | null;
  layer: GateLayer | null;
  facts: string[];
  rulesVersion: string | null;
  traceId: number | null;
};

export type GateDecisionFilter = {
  agent?: string;
  thread?: string;
  decisions?: GateDecision[];
  rule?: string;
  layer?: GateLayer;
  /** Rows with a seq below this one. */
  before?: number;
  limit: number;
};

/** What the gate pages read from the audit table (ADR 0149). */
export interface GateQueries {
  /** Newest first; `next` is the cursor for the page after, when there is one. */
  gateDecisions(filter: GateDecisionFilter): {
    rows: GateDecisionRow[];
    next?: number;
  };
  gateDecision(id: number): GateDecisionRow | null;
  /** The sha256 of each rules file of an audited version, if it was kept. */
  gateRulesFiles(hash: string): Record<string, string> | null;
  /** Decisions since `since` made by a team or agent rule named `rule`, by agent and decision. */
  gateChanged(
    rule: string,
    since: string,
  ): Record<string, Partial<Record<GateDecision, number>>>;
}
