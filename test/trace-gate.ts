// A gate over the project's (or a fixture's) rules that traces, and the
// parsed trace of one of its decisions, for the gate trace tests.
import { loadSpecs } from "../src/adapters/definitions/agents.ts";
import {
  createPrologGate,
  type TraceMode,
} from "../src/adapters/swipl/gate.ts";
import { PrologRules } from "../src/adapters/swipl/rules.ts";
import type { Trace, TraceNode } from "../src/contract/gate.ts";
import { teamsDirFor } from "../src/core/domain/team.ts";
import type { GateResult } from "../src/core/domain/types.ts";
import type { Gate } from "../src/ports/gate.ts";
import { engine, RULES_DIR } from "./prolog.ts";

/** A gate that traces every decision (or as `mode` says), returning `detail`. */
export function tracedGate(
  agentsDir: string,
  opts: {
    rulesDir?: string;
    teamsDir?: string;
    granted?: () => boolean;
    mode?: TraceMode;
    cap?: number;
  } = {},
): { gate: Gate; rules: PrologRules } {
  const rules = new PrologRules(
    engine,
    opts.rulesDir ?? RULES_DIR,
    agentsDir,
    opts.teamsDir ?? teamsDirFor(agentsDir),
  );
  const gate = createPrologGate({
    rules,
    agents: () => loadSpecs(agentsDir),
    ...(opts.granted && { granted: opts.granted }),
    traceMode: () => opts.mode ?? "all",
    ...(opts.cap !== undefined && { traceNodeCap: opts.cap }),
  });
  return { gate, rules };
}

/** The trace a decision carried, parsed. */
export function traceOf(result: GateResult): Trace {
  const json = result.detail?.trace;
  if (!json) throw new Error("the decision has no trace");
  return JSON.parse(json) as Trace;
}

/** Every node of the tree, in order. */
export function nodes(trace: Trace): TraceNode[] {
  const out: TraceNode[] = [];
  const visit = (n: TraceNode) => {
    out.push(n);
    for (const c of n.children) visit(c);
  };
  visit(trace.root);
  return out;
}
