# 0104. Agent cards show task routes

- Status: accepted
- Date: 2026-12-09

## Context

The Agents view cards showed "Can message" (`can_message`) and "Reaches" (`reachable/2`, which follows only `can_message` hops, [0033](0033-prolog-decide-clauses.md)). Since the dev and ML rosters ([0076](0076-dev-agent-roster.md), [0087](0087-ml-agent-roster.md)) every agent has `can_message: []`: agents work through tasks, allowed by the receiver's `accepts_tasks_from` ([0065](0065-tasks-on-the-queue.md)), the team route of a lead ([0096](0096-teams.md)) and each agent's own `restrict/3` rules ([0083](0083-agent-rules-restrict-only.md)). So every card read "nobody" twice, even for `lead`, `ml-planner` and `ui-lead`, which hand work to several agents. The `ux-evaluator` agent reported it as misleading (severity 2, plausible; [0101](0101-ui-quality-team.md)).

## Decision

- **Each card shows two task rows:**
  - **Takes tasks from**: the agent's `accepts_tasks_from` in words: `*` is "anyone", `external:*` is "outside sessions", `human` is "you", other entries as written; empty is "nobody".
  - **Hands tasks to**: the agents the gate lets it hand a task to; "any agent" when that is every other loaded agent.
- **"Hands tasks to" comes from the gate itself.** A new `hands_task(From, To)` in `rules/reach.pl` asks `decide/4` about `create_task(To, none)` with no thread and no task, so `accepts_tasks_from`, `team_routes/2` and the acting agent's own rules all count, and the card cannot drift from what a call would meet. The per-task guards (depth, cycles, open tasks, budget) depend on a running task and do not apply. `GET /api/agents` entries gain `acceptsTasksFrom` (as written) and `handsTasksTo` (sorted ids).
- **The message rows show only when the agent has `can_message` entries**, renamed "Messages" and "Reaches by message"; the details panel's line becomes "Reaches by message".

For the current roster: `lead` hands tasks to `architect`, `builder`, `reviewer` (its own rules narrow its team route); `ml-planner` to its four members plus `reviewer` and `researcher`; `ui-lead` to `builder`, `ui-designer`, `ux-evaluator`; `ops` to `builder`, `debugger`, `lead`; `architect` to `researcher`, `scout`; the others to nobody. Every agent takes tasks from anyone except `ops` (you and outside sessions).

## Alternatives considered

- **Only relabel the rows "direct messaging".** Honest, but leaves the card saying nothing about how agents actually connect.
- **"Hands tasks to" from team membership.** Simple, but wrong: `lead` may not hand tasks to `scout` or `debugger` although they are in its team, and `ops` and `architect` hand tasks without being leads.
- **Expand "Takes tasks from" into agent ids through the gate.** Accurate but long ("anyone" becomes twelve names) and loses outside sessions and the human, which are not agents.

## Consequences

- A card now says how work reaches an agent and where it can send it, matching the gate.
- `GET /api/agents` runs one more Prolog query, a `decide/4` per pair of agents (256 for 16 agents); fine at this size, worth caching if the roster grows a lot.
- A route that needs a task context (a budget, a depth) can still be refused at run time although the card lists it.
