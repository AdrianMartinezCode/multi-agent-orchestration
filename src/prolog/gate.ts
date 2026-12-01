// The gate in Prolog (ADR 0033): rules/*.pl decide, this file only feeds
// them facts and maps the answer. Any error fails closed with rules_error/0.
import type { Gate } from "../gate.ts";
import type { AgentSpec, GateResult } from "../types.ts";
import { actionTerm, decisionFacts } from "./facts.ts";
import { type PrologRules, RulesLoadError } from "./rules.ts";

export type PrologGateOptions = {
  rules: PrologRules;
  /** Every agent's spec, read on each decision (recursive rules need all). */
  agents: () => AgentSpec[];
};

const RULES_ERROR: GateResult = { decision: "deny", rule: "rules_error/0" };
const DECISIONS = new Set<string>(["allow", "deny", "ask"]);

const DECIDE = "action_term(L, Action), decide(Agent, Action, D, R)";

/** Prints an error unless the rules loader already did. */
export function reportRulesError(err: unknown): void {
  if (err instanceof RulesLoadError) return;
  process.stderr.write(`gate: rules_error: ${String(err)}\n`);
}

export function createPrologGate({ rules, agents }: PrologGateOptions): Gate {
  return async (input) => {
    try {
      // Synchronous from here to the answer, so calls cannot interleave.
      rules.load();
      rules.engine.assertFacts(decisionFacts(input, agents()));
      const answer = rules.engine.once(DECIDE, {
        Agent: input.agent,
        L: actionTerm(input),
      });
      const decision = answer?.D;
      const rule = answer?.R;
      if (typeof decision !== "string" || !DECISIONS.has(decision)) {
        throw new Error(`decide/4 gave no decision: ${JSON.stringify(answer)}`);
      }
      if (typeof rule !== "string") {
        throw new Error(`decide/4 gave no rule: ${JSON.stringify(answer)}`);
      }
      return { decision: decision as GateResult["decision"], rule };
    } catch (err) {
      reportRulesError(err);
      return RULES_ERROR;
    }
  };
}
