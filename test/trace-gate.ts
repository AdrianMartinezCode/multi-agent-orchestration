// A gate over the project's (or a fixture's) rules that traces, and the
// parsed trace of one of its decisions, for the gate trace tests.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { specLoader } from "../src/adapters/definitions/spec-cache.ts";
import {
  createPrologGate,
  type TraceMode,
} from "../src/adapters/swipl/gate.ts";
import { PrologRules } from "../src/adapters/swipl/rules.ts";
import type { Trace, TraceNode } from "../src/contract/gate.ts";
import { teamsDirFor } from "../src/core/domain/team.ts";
import type { GateResult } from "../src/core/domain/types.ts";
import type { Gate } from "../src/ports/gate.ts";
import { engine, RULES_DIR, rulesWithFirst } from "./prolog.ts";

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
    // As the production gate: read again only after a file changes (ADR 0176).
    agents: specLoader(agentsDir, []),
    ...(opts.granted && { granted: opts.granted }),
    traceMode: () => opts.mode ?? "all",
    ...(opts.cap !== undefined && { traceNodeCap: opts.cap }),
  });
  return { gate, rules };
}

/**
 * A copy of rules/ with `clause` first among the decide_rule/4 clauses and
 * `probe` (predicates it calls) as core/probe.pl. For the tracer tests.
 */
export function probeRules(clause: string, probe: string): string {
  const dir = rulesWithFirst(clause);
  writeFileSync(join(dir, "core", "probe.pl"), probe);
  return dir;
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
