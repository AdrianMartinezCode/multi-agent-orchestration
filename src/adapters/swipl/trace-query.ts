// Runs rules/core/trace.pl's trace_decide/8 over the facts already asserted
// and turns what it logged into the contract's Trace.
import type {
  Answer,
  ClauseRef,
  FactGroup,
  Trace,
  TraceNode,
} from "../../contract/gate.ts";
import type { Fact, PlValue } from "../../core/domain/gate.ts";
import type { PrologEngine } from "./engine.ts";
import { factText } from "./fact-text.ts";
import { buildTree, errorSite, type RawTrace } from "./trace.ts";
import {
  buildSteps,
  type ClauseSources,
  type PlainSteps,
} from "./trace-steps.ts";

/** Nodes logged before the tracer stops and the rest runs plain. */
export const DEFAULT_NODE_CAP = 5000;

const TRACE_DECIDE =
  "trace_decide(Agent, Action, Cap, D, R, Rows, Steps, Trunc)";
const TRACE = `action_term(L, Action), ${TRACE_DECIDE}`;
// The action is text a caller typed: only parse_action/5's valid terms reach the tracer.
const TRACE_TEXT = `parse_action(S, Action, ok, _, _), ${TRACE_DECIDE}`;

export type Traced = Answer & { raw: RawTrace };

/** The tracer's answer and log for one decision. Throws on a Prolog error. */
export function runTrace(
  engine: PrologEngine,
  agent: string,
  action: PlValue[],
  cap: number,
): Traced {
  return traced(engine.once(TRACE, { Agent: agent, L: action, Cap: cap }));
}

/** `runTrace` for an action given as `writeq` text, checked by `parse_action/5`. */
export function runTraceText(
  engine: PrologEngine,
  agent: string,
  text: string,
  cap: number,
): Traced {
  return traced(engine.once(TRACE_TEXT, { Agent: agent, S: text, Cap: cap }));
}

function traced(a: ReturnType<PrologEngine["once"]>): Traced {
  if (!a) throw new Error("trace_decide/8 failed");
  const rows = a.Rows;
  const steps = a.Steps;
  if (!Array.isArray(rows) || !Array.isArray(steps)) {
    throw new Error("trace_decide/8 gave no rows");
  }
  return {
    decision: String(a.D) as Answer["decision"],
    rule: String(a.R),
    raw: { rows, steps, truncated: Number(a.Trunc) },
  };
}

export type TraceInput = {
  rulesVersion: string;
  /** The decision facts as writeq text. */
  decisionFacts: string[];
  /** The acting agent's facts. */
  agentFacts: Fact[];
  /** `name/arity` of the facts that come with the decision, not the agent. */
  decisionPreds: Set<string>;
  plain: PlainSteps;
  /** Where the rules assigned by `rules:` entries came from (ADR 0154). */
  sources?: ClauseSources;
};

/** The proof tree, the five layer steps and the facts of one traced decision. */
export function buildTrace(raw: RawTrace, input: TraceInput): Trace {
  const trace = buildPlainTrace(raw, input);
  if (input.sources) relocateClauses(trace, input.sources.relocate);
  return trace;
}

/** Every clause ref of the trace, replaced by `relocate`'s answer. */
function relocateClauses(
  trace: Trace,
  relocate: (ref: ClauseRef) => ClauseRef,
): void {
  const visit = (node: TraceNode) => {
    if (node.clause) node.clause = relocate(node.clause);
    if (node.cut) node.cut.at = relocate(node.cut.at);
    for (const c of node.children) visit(c);
  };
  visit(trace.root);
  for (const step of trace.steps) {
    if (step.clause) step.clause = relocate(step.clause);
    for (const c of [
      ...(step.level?.candidates ?? []),
      ...(step.level?.entered ?? []),
      ...(step.level?.chosen ? [step.level.chosen] : []),
    ]) {
      if (c.clause) c.clause = relocate(c.clause);
    }
  }
  if (trace.error?.at) trace.error.at = relocate(trace.error.at);
}

function buildPlainTrace(raw: RawTrace, input: TraceInput): Trace {
  const tree = buildTree(raw, input.decisionPreds);
  const stepRows = raw.steps.filter((r) => r[0] !== "error");
  const trace: Trace = {
    rulesVersion: input.rulesVersion,
    steps: buildSteps(stepRows, input.plain, tree.byId, input.sources),
    facts: {
      decision: input.decisionFacts,
      agent: factGroups(input.agentFacts, tree.root, tree.byId, tree.parentOf),
    },
    root: tree.root,
    nodeCount: tree.nodeCount,
  };
  if (raw.truncated > 0) trace.truncatedAt = raw.truncated;
  const err = raw.steps.find((r) => r[0] === "error");
  if (err) {
    const site = errorSite(tree.byId, tree.parentOf);
    trace.error = { term: String(err[1]), ...site };
  }
  return trace;
}

/** The agent's facts by predicate, with the rules whose clauses read each. */
function factGroups(
  facts: Fact[],
  root: TraceNode,
  byId: Map<number, TraceNode>,
  parentOf: Map<number, number>,
): FactGroup[] {
  const readers = new Map<string, Set<string>>();
  const visit = (n: TraceNode) => {
    if (n.kind === "goal") {
      const reader = byId.get(parentOf.get(n.id) ?? -1);
      if (n.pred && reader?.pred) {
        const set = readers.get(n.pred) ?? new Set<string>();
        set.add(reader.pred);
        readers.set(n.pred, set);
      }
    }
    for (const c of n.children) visit(c);
  };
  visit(root);
  const groups = new Map<string, FactGroup>();
  for (const f of facts) {
    const pred = `${f.name}/${f.args.length}`;
    const g = groups.get(pred) ?? {
      pred,
      facts: [],
      usedBy: [...(readers.get(pred) ?? [])].sort(),
    };
    g.facts.push(factText(f));
    groups.set(pred, g);
  }
  return [...groups.values()];
}
