// The gate and reachability over one rules folder and one agents folder.
import { loadSpecs } from "../agent.ts";
import type { Gate } from "../gate.ts";
import type { PrologEngine } from "./engine.ts";
import { createPrologGate } from "./gate.ts";
import { createReaches, type Reaches } from "./reach.ts";
import { PrologRules } from "./rules.ts";

export type PrologDeps = { gate: Gate; reaches: Reaches };

/** Agent specs are read from `agentsDir` on every call. */
export function prologDeps(opts: {
  engine: PrologEngine;
  rulesDir: string;
  agentsDir: string;
}): PrologDeps {
  const rules = new PrologRules(opts.engine, opts.rulesDir);
  const agents = () => loadSpecs(opts.agentsDir);
  return {
    gate: createPrologGate({ rules, agents }),
    reaches: createReaches({ rules, agents }),
  };
}
