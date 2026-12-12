// The gate and reachability over one rules folder and one agents folder.
import { loadSpecs } from "../agent.ts";
import type { Gate } from "../ports/gate.ts";
import type { PrologEngine } from "./engine.ts";
import { createPrologGate, type Granted } from "./gate.ts";
import { createHandsTasks, createReaches, type Reaches } from "./reach.ts";
import { PrologRules } from "./rules.ts";

export type PrologDeps = { gate: Gate; reaches: Reaches; handsTasks: Reaches };

/** Agent specs are read from `agentsDir` on every call. */
export function prologDeps(opts: {
  engine: PrologEngine;
  rulesDir: string;
  agentsDir: string;
  granted?: Granted;
}): PrologDeps {
  const rules = new PrologRules(opts.engine, opts.rulesDir, opts.agentsDir);
  const agents = () => loadSpecs(opts.agentsDir);
  return {
    gate: createPrologGate({
      rules,
      agents,
      ...(opts.granted && { granted: opts.granted }),
    }),
    reaches: createReaches({ rules, agents }),
    handsTasks: createHandsTasks({ rules, agents }),
  };
}
