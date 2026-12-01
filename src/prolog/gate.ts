// The gate in Prolog (ADR 0033): rules/*.pl decide, this file only feeds
// them facts and maps the answer. Any error fails closed with rules_error/0.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Gate } from "../gate.ts";
import type { AgentSpec, GateResult } from "../types.ts";
import type { PrologEngine } from "./engine.ts";
import { actionTerm, decisionFacts } from "./facts.ts";

export type PrologGateOptions = {
  engine: PrologEngine;
  /** Folder holding the `*.pl` rule files, consulted once here. */
  rulesDir: string;
  /** Every agent's spec, read on each decision (recursive rules need all). */
  agents: () => AgentSpec[];
};

const RULES_ERROR: GateResult = { decision: "deny", rule: "rules_error/0" };
const DECISIONS = new Set<string>(["allow", "deny", "ask"]);

const DECIDE = "action_term(L, Action), decide(Agent, Action, D, R)";

/** The rule files in `dir`, sorted by name. */
export function readRules(dir: string): { name: string; text: string }[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".pl"))
    .sort()
    .map((name) => ({ name, text: readFileSync(join(dir, name), "utf8") }));
}

export function createPrologGate({
  engine,
  rulesDir,
  agents,
}: PrologGateOptions): Gate {
  let loadError: unknown = null;
  try {
    engine.consult(readRules(rulesDir));
  } catch (err) {
    loadError = err;
  }

  return async (input) => {
    try {
      if (loadError) throw loadError;
      // Synchronous from here to the answer, so calls cannot interleave.
      engine.assertFacts(decisionFacts(input, agents()));
      const answer = engine.once(DECIDE, {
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
      process.stderr.write(`gate: rules_error: ${String(err)}\n`);
      return RULES_ERROR;
    }
  };
}
