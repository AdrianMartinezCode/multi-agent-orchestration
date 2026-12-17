// Who each agent can reach, from rules/core/reach.pl, shown by GET /api/agents
// and the page: reachable/2 follows can_message/2 hops (ADR 0033), and
// hands_task/2 asks the gate which agents it may hand a task to (ADR 0104).
import type { AgentId, AgentSpec } from "../../core/domain/types.ts";
import { agentFacts } from "./facts.ts";
import { reportRulesError } from "./gate.ts";
import type { PrologRules } from "./rules.ts";

/** Agent id → the other agents it can reach, sorted. */
export type Reaches = () => Record<AgentId, AgentId[]>;

type Opts = { rules: PrologRules; agents: () => AgentSpec[] };

/** Agent id → every other agent `Goal` relates it to, sorted. */
const pairsQuery = (goal: string) =>
  `findall([F, Ts], (agent(F), findall(T, (${goal}, T \\== F), Ts0), sort(Ts0, Ts)), Pairs)`;

/** Empty while the rules do not load or the query fails. */
function createPairs(goal: string, { rules, agents }: Opts): Reaches {
  const query = pairsQuery(goal);
  return () => {
    try {
      rules.load();
      rules.engine.assertFacts(agentFacts(agents()));
      const pairs = rules.engine.once(query)?.Pairs as [AgentId, AgentId[]][];
      return Object.fromEntries(pairs ?? []);
    } catch (err) {
      reportRulesError(err);
      return {};
    }
  };
}

/** By direct messages: `reachable/2`. */
export const createReaches = (opts: Opts): Reaches =>
  createPairs("reachable(F, T)", opts);

/**
 * By tasks: `hands_task/2`, the agents the gate lets each one hand a task
 * to outside any task (no depth, open-task or budget limits yet), with the
 * agent's own rules applied.
 */
export const createHandsTasks = (opts: Opts): Reaches =>
  createPairs("hands_task(F, T)", opts);
