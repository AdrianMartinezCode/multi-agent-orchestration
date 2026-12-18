// The gate in Prolog (ADR 0033): rules/*.pl decide, this file only feeds
// them facts and maps the answer. Any error fails closed with rules_error/0.
// With `traceMode` it also traces a decision, after the plain answer and in
// the same synchronous block, and compares the two (rules/core/trace.pl).

import {
  type GateDetail,
  type GateLayer,
  layerOf,
} from "../../core/domain/gate.ts";
import { type Mode, shouldTrace } from "../../core/domain/gate-traces.ts";
import type { AgentSpec, GateResult } from "../../core/domain/types.ts";
import type { Gate, GateInput } from "../../ports/gate.ts";
import type { Fact } from "./engine.ts";
import { factText } from "./fact-text.ts";
import { actionKey, actionTerm, contextFacts, specFactsOf } from "./facts.ts";
import { type PrologRules, RulesLoadError } from "./rules.ts";
import { buildTrace, DEFAULT_NODE_CAP, runTrace } from "./trace-query.ts";
import type { PlainSteps } from "./trace-steps.ts";

/** Which decisions get a trace: none, those that are not allow, or all. */
export type TraceMode = Mode;

export type PrologGateOptions = {
  rules: PrologRules;
  /** Every agent's spec, read on each decision (recursive rules need all). */
  agents: () => AgentSpec[];
  /** Whether an approved grant exists for the agent and action key (ADR 0037). */
  granted?: Granted;
  /** How an agent's decisions are traced, read on each decision; none: off. */
  traceMode?: (agent: string) => TraceMode;
  /** Nodes logged per trace before the rest runs plain (default 5000). */
  traceNodeCap?: number;
  /** Return `detail` with the result, when the caller keeps it (the audit). */
  detail?: boolean;
};

export type Granted = (agent: string, key: string) => boolean;

const GRANTED: Fact = { name: "granted", args: [] };

const RULES_ERROR: GateResult = { decision: "deny", rule: "rules_error/0" };
const DECISIONS = new Set<string>(["allow", "deny", "ask"]);

// decide_steps/5 is decide/4 with the answer after each step. A rules folder
// without it (a test's stand-in decide/4) still decides, with no steps.
const DECIDE =
  "action_term(L, Action), " +
  "( current_predicate(decide_steps/5) " +
  "-> decide_steps(Agent, Action, steps(D0-R0, D1-R1, D2-R2), D, R), Steps = [D0, R0, D1, R1, D2, R2] " +
  "; decide(Agent, Action, D, R), Steps = [] ), " +
  "format(atom(Term), '~q', [Action])";

/** Prints an error unless the rules loader already did. */
export function reportRulesError(err: unknown): void {
  if (err instanceof RulesLoadError) return;
  process.stderr.write(`gate: rules_error: ${String(err)}\n`);
}

type Answer = { decision: GateResult["decision"]; rule: string };

export function createPrologGate(options: PrologGateOptions): Gate {
  const { rules, agents, granted } = options;
  const wantDetail = options.detail === true || options.traceMode !== undefined;
  return async (input) => {
    // Synchronous from here to the answer, so calls cannot interleave.
    let agentFacts: Fact[] = [];
    let context: Fact[] = [];
    let asserted = false;
    let plain: PlainSteps | undefined;
    let term: string | undefined;
    let answer: Answer = RULES_ERROR;
    try {
      rules.load();
      if (input.agent !== "human") rules.checkAgent(input.agent);
      if (input.spec?.team) rules.checkTeam(input.spec.team);
      const grant = granted?.(input.agent, actionKey(input)) ?? false;
      agentFacts = specFactsOf(input, agents());
      context = [...contextFacts(input), ...(grant ? [GRANTED] : [])];
      rules.engine.assertFacts([...agentFacts, ...context]);
      asserted = true;
      const found = rules.engine.once(DECIDE, {
        Agent: input.agent,
        L: actionTerm(input),
      });
      plain = plainOf(found);
      answer = plain.final;
      if (typeof found?.Term === "string") term = found.Term;
    } catch (err) {
      reportRulesError(err);
    }
    if (!wantDetail) return answer;
    return {
      ...answer,
      detail: detailOf(options, input, {
        answer,
        plain,
        term,
        // After an error the facts are asserted when the failure came from the
        // rules themselves, and the tracer can still show where it was raised.
        trace: asserted ? { agentFacts, context } : undefined,
      }),
    };
  };
}

export function plainOf(
  found: ReturnType<PrologRules["engine"]["once"]>,
): PlainSteps {
  const decision = found?.D;
  const rule = found?.R;
  if (typeof decision !== "string" || !DECISIONS.has(decision)) {
    throw new Error(`decide/4 gave no decision: ${JSON.stringify(found)}`);
  }
  if (typeof rule !== "string") {
    throw new Error(`decide/4 gave no rule: ${JSON.stringify(found)}`);
  }
  const final: Answer = { decision: decision as Answer["decision"], rule };
  const s = found?.Steps;
  if (!Array.isArray(s) || s.length !== 6) {
    return { after: [final, final, final], final };
  }
  const at = (i: number): Answer => ({
    decision: s[i] as Answer["decision"],
    rule: s[i + 1] as string,
  });
  return { after: [at(0), at(2), at(4)], final };
}

type Outcome = {
  answer: Answer;
  plain: PlainSteps | undefined;
  term: string | undefined;
  trace: { agentFacts: Fact[]; context: Fact[] } | undefined;
};

function detailOf(
  options: PrologGateOptions,
  input: GateInput,
  { answer, plain, term, trace }: Outcome,
): GateDetail {
  const failed = plain === undefined;
  const steps: PlainSteps = plain ?? {
    after: [RULES_ERROR, RULES_ERROR, RULES_ERROR] as PlainSteps["after"],
    final: RULES_ERROR,
  };
  const layer: GateLayer = failed
    ? "error"
    : layerOf([...steps.after, steps.final]);
  const facts = (trace?.context ?? []).map(factText);
  let rulesVersion = "";
  let rulesFiles: Record<string, string> | undefined;
  try {
    const version = options.rules.version();
    rulesVersion = version.hash;
    rulesFiles = version.files;
  } catch {
    // The version is evidence, not a decision input.
  }
  const detail: GateDetail = {
    base: steps.after[0],
    layer,
    facts,
    rulesVersion,
    ...(rulesFiles && { rulesFiles }),
    ...(term !== undefined && { term }),
  };
  if (trace && shouldTrace(modeOf(options, input.agent), answer.decision)) {
    const json = tracedJson(options, input, answer, steps, detail, trace);
    if (json) detail.trace = json;
  }
  return detail;
}

/** The agent's mode; a setting that cannot be read means no trace, never a denial. */
function modeOf(options: PrologGateOptions, agent: string): TraceMode {
  try {
    return options.traceMode?.(agent) ?? "off";
  } catch (err) {
    process.stderr.write(`gate: trace_error: mode: ${String(err)}\n`);
    return "off";
  }
}

/**
 * The trace as JSON, or undefined: a tracer that throws or answers otherwise
 * than the plain gate is logged and dropped, and the plain answer stands.
 */
function tracedJson(
  options: PrologGateOptions,
  input: GateInput,
  answer: Answer,
  plain: PlainSteps,
  detail: GateDetail,
  { agentFacts }: { agentFacts: Fact[]; context: Fact[] },
): string | undefined {
  try {
    const traced = runTrace(
      options.rules.engine,
      input.agent,
      actionTerm(input),
      options.traceNodeCap ?? DEFAULT_NODE_CAP,
    );
    if (traced.decision !== answer.decision || traced.rule !== answer.rule) {
      process.stderr.write(
        `gate: trace_invalid: plain ${answer.decision} ${answer.rule}, traced ${traced.decision} ${traced.rule}\n`,
      );
      return undefined;
    }
    const mine = agentFacts.filter((f) => f.args[0] === input.agent);
    const decisionPreds = new Set(
      contextFacts(input).map((f) => `${f.name}/${f.args.length}`),
    );
    return JSON.stringify(
      buildTrace(traced.raw, {
        rulesVersion: detail.rulesVersion,
        decisionFacts: detail.facts,
        agentFacts: mine,
        decisionPreds,
        plain,
        sources: options.rules.clauseSources(),
      }),
    );
  } catch (err) {
    process.stderr.write(`gate: trace_error: ${String(err)}\n`);
    return undefined;
  }
}
