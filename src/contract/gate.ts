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

/** A source clause: repo path, line, predicate, 1-based index in it, origin. */
export type ClauseRef = {
  file: string;
  line: number;
  pred: string;
  index: number;
  origin: Origin;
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
