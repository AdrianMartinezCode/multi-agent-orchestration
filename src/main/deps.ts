// The gate and reachability over one rules folder and one agents folder.

import { join } from "node:path";
import { loadAllSpecs } from "../adapters/definitions/agents.ts";
import {
  loadRuleAssignments,
  readCatalogue,
} from "../adapters/definitions/rule-assignments.ts";
import { PrologEngine } from "../adapters/swipl/engine.ts";
import { PrologExplainer } from "../adapters/swipl/explain.ts";
import { actionKey } from "../adapters/swipl/facts.ts";
import { createPrologGate, type Granted } from "../adapters/swipl/gate.ts";
import type { GateExplainer } from "../adapters/swipl/gate-explain.ts";
import {
  createHandsTasks,
  createReaches,
  type Reaches,
} from "../adapters/swipl/reach.ts";
import { PrologRules } from "../adapters/swipl/rules.ts";
import type { ActionKey } from "../core/app/approvals.ts";
import type { Mode } from "../core/domain/gate-traces.ts";
import {
  corePluginRoot,
  type PluginRoots,
  rootsNow,
} from "../core/domain/plugin-root.ts";
import type { Catalogue } from "../core/domain/rule-assignments.ts";
import { teamsDirFor } from "../core/domain/team.ts";
import type { Gate } from "../ports/gate.ts";

export type PrologDeps = {
  gate: Gate;
  /** The key a grant matches, for the approvals in core (ADR 0037). */
  actionKey: ActionKey;
  reaches: Reaches;
  handsTasks: Reaches;
  /** Explain, matrix and the rules browser over the same rules (ADR 0153). */
  explainer: GateExplainer;
};

/** The rule catalogue of `rulesDir`; a folder with none offers no rule, so any `rules:` entry is an error. */
function catalogueIn(rulesDir: string): Catalogue {
  try {
    return readCatalogue(rulesDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
}

/** An engine over the rules next to `agentsDir`, for the `gate` command; read-only. */
export async function startExplainer(
  agentsDir: string,
  rulesDir = join(corePluginRoot(agentsDir).serverRoot, "rules"),
  plugins: PluginRoots = [],
): Promise<GateExplainer> {
  const { explainer } = prologDeps({
    engine: await PrologEngine.start(),
    rulesDir,
    agentsDir,
    plugins,
  });
  return explainer;
}

/**
 * Agent specs are read from `agentsDir` on every call; team rules from
 * `teamsDir`, which sits next to `agentsDir` unless given.
 */
export function prologDeps(opts: {
  engine: PrologEngine;
  rulesDir: string;
  agentsDir: string;
  teamsDir?: string;
  /** Plugin roots whose agents the gate knows besides core's (ADR 0154); their rules come later. */
  plugins?: PluginRoots;
  granted?: Granted;
  /** How an agent's decisions are traced; every decision then carries its detail (ADR 0153). */
  traceMode?: (agent: string) => Mode;
}): PrologDeps {
  const teamsDir = opts.teamsDir ?? teamsDirFor(opts.agentsDir);
  const rules = new PrologRules(
    opts.engine,
    opts.rulesDir,
    opts.agentsDir,
    teamsDir,
    // The `rules:` of every plugin, team and agent, as uses/1,2 files (ADR 0154).
    // A plugin whose `rules:` do not load has its agents denied as rules_error.
    () =>
      loadRuleAssignments(
        opts.agentsDir,
        rootsNow(opts.plugins ?? []),
        catalogueIn(opts.rulesDir),
        teamsDir,
      ),
  );
  const agents = () => loadAllSpecs(opts.agentsDir, opts.plugins ?? []);
  return {
    gate: createPrologGate({
      rules,
      agents,
      ...(opts.granted && { granted: opts.granted }),
      ...(opts.traceMode && { traceMode: opts.traceMode }),
    }),
    actionKey,
    reaches: createReaches({ rules, agents }),
    handsTasks: createHandsTasks({ rules, agents }),
    explainer: new PrologExplainer(rules, agents),
  };
}
