// Which agents each agent can reach through can_message/2 hops, from
// reachable/2 in rules/reach.pl. Shown by GET /api/agents and the page.
import type { AgentId, AgentSpec } from "../types.ts";
import { agentFacts } from "./facts.ts";
import { reportRulesError } from "./gate.ts";
import type { PrologRules } from "./rules.ts";

/** Agent id → the other agents it can reach, sorted. */
export type Reaches = () => Record<AgentId, AgentId[]>;

const QUERY =
  "findall([F, Ts], (agent(F), findall(T, (reachable(F, T), T \\== F), Ts0), sort(Ts0, Ts)), Pairs)";

/** Empty while the rules do not load or the query fails. */
export function createReaches({
  rules,
  agents,
}: {
  rules: PrologRules;
  agents: () => AgentSpec[];
}): Reaches {
  return () => {
    try {
      rules.load();
      rules.engine.assertFacts(agentFacts(agents()));
      const pairs = rules.engine.once(QUERY)?.Pairs as [AgentId, AgentId[]][];
      return Object.fromEntries(pairs ?? []);
    } catch (err) {
      reportRulesError(err);
      return {};
    }
  };
}
