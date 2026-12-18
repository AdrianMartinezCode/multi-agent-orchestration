// The gate trace as the page reads it (docs/design/gate-view/DESIGN.md, with
// the changes in SPEC.md "Contract changes"). Every term is a string in
// `writeq` form, so it pastes into swipl.

export type D = "allow" | "ask" | "deny";
export type Strength = "default" | "firm" | "invariant";
export type Origin =
  | "core"
  | "lib"
  | `feature:${string}`
  | `team:${string}`
  | `agent:${string}`;

/**
 * A source clause: repo path, line, predicate, 1-based index in it, origin.
 * A rule assigned by a `rules:` entry (ADR 0154) names the plugin.md, team.md
 * or agent.md that has the entry as `file`, its path as read, and the plugin
 * that owns it, if any.
 */
export type ClauseRef = {
  file: string;
  line: number;
  pred: string;
  index: number;
  origin: Origin;
  plugin?: string;
};

export type Answer = { decision: D; rule: string };

export type Candidate = {
  decision: D;
  strength: Strength;
  name: string;
  kind: "tighten" | "general";
  via: "restrict" | "uses" | "rule";
  clause?: ClauseRef;
};

export type StepName = "decide_rule" | "team" | "agent" | "taint" | "grant";

export type LayerStep = {
  step: StepName;
  in: Answer | null;
  out: Answer;
  changed: boolean;
  /** false: no such level, or an invariant above locked it. */
  applied: boolean;
  clause?: ClauseRef;
  /** Jump target in the tree. */
  nodeId: number;
  /** team and agent steps. */
  level?: {
    module: string;
    candidates: Candidate[];
    entered: Candidate[];
    chosen?: Candidate;
    floor: [D, D];
    lock: [boolean, boolean];
    loosens?: string;
  };
  /** decide_rule: core_strength/3 of the answer. */
  strength?: Strength;
};

export type Port = "call" | "exit" | "fail" | "redo" | "exception";

/**
 * An AND/OR proof tree. A `goal` node's children are the clauses it tried (or,
 * for `\+`, `findall`, `forall`, `foldl`, `catch`, `once`, `ignore`, the goals
 * inside); a `clause` node's children are its body goals.
 */
export type TraceNode = {
  /** In order of call, stable within a trace. */
  id: number;
  kind: "goal" | "clause" | "fact" | "builtin" | "cut";
  goal: string;
  goalAtExit?: string;
  pred?: string;
  module?: string;
  clause?: ClauseRef;
  ports: Port[];
  /** Where each port came in the run's event order, one per port; a trace stored before this has none. */
  at?: number[];
  result: "matched" | "failed" | "exception" | "not_tried";
  /** "head": the head did not unify; a number: the child that failed. */
  failedAt?: "head" | number;
  bindings?: { name: string; value: string }[];
  cut?: { at: ClauseRef; pruned: number; prunedPred: string };
  factSource?: "agent" | "decision";
  collapsed?: { count: number; pred: string };
  exception?: string;
  children: TraceNode[];
};

export type FactGroup = { pred: string; facts: string[]; usedBy: string[] };

export type Trace = {
  decisionId?: number;
  rulesVersion: string;
  /** Always 5, in order. */
  steps: LayerStep[];
  facts: { decision: string[]; agent: FactGroup[] };
  root: TraceNode;
  nodeCount: number;
  truncatedAt?: number;
  error?: { term: string; at?: ClauseRef; nodeId?: number };
  /** Explain and re-evaluation only: the tracer's own answer when it differed. */
  invalid?: Answer;
};

// What /api/gate/* serves around the trace (SPEC.md "Contract changes").

export type Mode = "off" | "non_allow" | "all";
export type TraceSettings = { default: Mode; agents: Record<string, Mode> };
/** GET /api/settings/gate-traces: the setting, and what the store holds. */
export type TraceSettingsView = TraceSettings & {
  stats: {
    tracesBytes: number;
    traces: number;
    maxBytes: number;
    maxDays: number;
  };
};

export type GateLayer =
  | "decide_rule"
  | "team"
  | "agent"
  | "taint"
  | "grant"
  | "error";

export type Decision = {
  /** The audit seq. */
  id: number;
  at: string;
  agent: string;
  threadId: string | null;
  messageId: string | null;
  actionKind: string;
  /** A `writeq` term; the action kind when the decision stored none (older rows). */
  action: string;
  decision: D;
  rule: string;
  /** null for rows from before the gate kept its detail. */
  base: Answer | null;
  layer: GateLayer | null;
  facts: string[];
  rulesVersion: string | null;
  traced: boolean;
};

export type DecisionPage = { decisions: Decision[]; next?: number };

export type RulesVersion = { hash: string; files: Record<string, string> };

export type Explanation = {
  decision: D;
  rule: string;
  reEvaluation?: {
    at: string;
    rulesVersion: string;
    originalRulesVersion: string | null;
    changedFiles: string[];
    storedFacts: string[];
    sameResult: boolean;
  };
  trace: Trace;
};

/** 400 bodies of explain and matrix. */
export type ActionError =
  | { error: "syntax"; message: string; column: number }
  | { error: "action"; message: string };

export type EntitySummary = {
  id: string;
  kind: "core" | "feature" | "lib" | "team" | "agent";
  label: string;
  clauseCount: number;
  error?: string;
};

export type Entity = EntitySummary & {
  files: {
    path: string;
    hash: string;
    loadError?: { line: number; message: string };
  }[];
  clauses: { ref: ClauseRef; text: string; rule?: string; hasCut: boolean }[];
  restricts?: {
    ref: ClauseRef;
    text: string;
    name: string;
    decision: D | null;
    via: string;
    form: "restrict" | "uses" | "rule";
    strength: Strength;
  }[];
  facts?: FactGroup[];
  members?: string[];
};

export type Affected = {
  rule: string;
  clause: ClauseRef | null;
  text: string;
  agents: {
    id: string;
    through: string;
    changed7d: Partial<Record<D, number>>;
  }[];
};

export type Matrix = {
  rulesVersion: string;
  columns: { label: string; term: string }[];
  rows: {
    agent: string;
    cells: { decision: D; rule: string; error?: string }[];
  }[];
};
