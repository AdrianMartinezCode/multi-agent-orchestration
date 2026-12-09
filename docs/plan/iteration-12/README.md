# Iteration 12 plan: teams of agents

Status: built (2026-12-09) by the server's own `lead` agent, epic by epic, waiting for the human's review. Design in [ADR 0096](../../decisions/0096-teams.md); research in [docs/research/teams](../../research/teams/README.md).

Test: **an outside session calls `create_task("team:dev", …)`; the task lands with the dev team's lead (`lead`), the lead's context lists its members, it hands a step to `architect`, and the page shows the task under the "Software development" team. The same session can still task `scout` directly, and `ops` (no team) works as before.**

## Requirements (from the human, 2026-12-09)

1. Agents can be grouped into teams. Each agent is in one team or in none.
2. A team always has a lead, which routes what reaches the team to its members.
3. Consumers (the human, outside sessions) can address a team or a single agent.
4. Internal agents can address a team or a single agent too.
5. Two teams to start: software development and machine learning. `ops` (and `researcher`) stay outside any team.
6. The page shows teams.

## What we found

- Agents never call each other: everything is a message or a task on the queue (ADR 0002, 0065). A team needs no new runtime; it is an **address** that resolves to its lead, plus **facts** the gate and the lead's context read.
- The lead and the ML planner already behave as team leads: they only hand steps to other agents with `create_task` and wait for results. Their member lists are hard-coded in prompts and in `agents/lead/rules/flow.pl`.
- The `reviewer` serves both flows (the ML planner uses its `ml-leakage` lens) and `researcher` serves the ML planner. With one team per agent, both stay reachable across teams as plain agents.
- Every target string goes through few places: `postFromHuman` (`src/post.ts`), `send_message` (`src/tools.ts`, `src/act.ts`), `createTask` (`src/task-service.ts`, and the agent-side create in `src/act.ts`), agentbus (`src/agentbus/*`).
- See the research summary for how LangGraph, CrewAI, AutoGen, the OpenAI Agents SDK, Claude Code agent teams and A2A model this.

## Epics

| # | Epic | Owns | Depends on | ADR |
| --- | --- | --- | --- | --- |
| E1 | Team model | `teams/<id>/team.md` (frontmatter `name`, `description`, `lead`, `members`; body = team charter), `src/teams.ts` loader and validation (lead and members exist, lead counts as member, an agent in at most one team, ids are plain names), `team` and `teamRole` on `AgentSpec`, gate facts `team/1`, `team_lead/2`, `team_member/2`; `teams/dev` and `teams/ml`; `test/teams-folder.test.ts` | none | 0096 |
| E2 | Addressing a team | `team:<id>` accepted wherever an agent id is (human post, `send_message`, `create_task` for agents and outside callers, CLI `send`); resolved to the lead before the gate; the address kept on the message and task (`messages.team`, `tasks.team`, schema v13); the gate action carries the team so rules can name it (`send(To)` / `create_task(To, Ws)` unchanged, plus `addressed_team/1` fact); error for an unknown team | E1 | 0096 |
| E3 | The lead routes | the lead's turn context gets its team block (charter, members with descriptions); lead prompts list no members by hand; `team_routes/2` lets a lead task its own members; per-agent `restrict/3` still tightens; `list_agents` returns `team` per agent and a `teams` list (id, name, description, lead, members, accepts tasks); the `orchestrate` skill and agent prompts say how to address a team | E1, E2 | 0096 |
| E4 | Teams on the page | `/api/agents` returns teams; the rail roster grouped by team (team header, lead first with a "lead" badge, "No team" last); the "To" picker offers teams (`team:dev — Software development (lead: lead)`) above agents grouped by team; messages and tasks addressed to a team show "to <team> via <lead>"; team and role in agent details; tasks view shows a team chip; demo seed has a team task | E2 | 0096 |
| E5 | CLI, docs and checks | `pnpm cli teams`; guide `docs/guides/teams.md`, updates to `adding-an-agent.md`, `tasks-and-orchestrators.md`, `web-page.md`, `architecture.md`, the `add-agent` skill, CLAUDE.md; acceptance test for the iteration test; browser check of the page | E1–E4 | — |

```
E1 ── E2 ── E3
        └── E4 ── E5
```

## Proposed defaults (the human can change them before building)

1. **Membership lives in `team.md`**, not in each `agent.md`: one file says who is in a team and who leads it, like a crew or supervisor definition. The agent's spec shows its team, derived.
2. **One team per agent.** A second team listing the same agent is a load error.
3. **Members stay directly addressable.** Addressing `scout` still reaches `scout` under its own `accepts_tasks_from`; the team address is the way in that gets the lead's routing. A team-only entry (`open: false`) is deferred until a real need.
4. **Cross-team work goes through tasks**: the ML planner tasks `reviewer` (dev team) directly, or `team:dev` for a whole change.
5. **Teams are flat**: a team's member is an agent, not a team. Nested teams are deferred.
6. **Team tasks count against the lead** for `max_concurrent_tasks`, budgets and depth: the lead is the agent doing it.

## Iteration checklist

1. [x] `pnpm check` passes.
2. [x] Unit: team loading and validation errors; facts; `team:` resolution for every entry point; gate cases for `team_routes/2`.
3. [x] Integration: a human post to `team:ml` wakes `ml-planner`; an agent's `create_task("team:dev")` reaches `lead`, result back to the caller; an outside `create_task("team:dev")` over `/mcp/external`; the acceptance test `test/acceptance-teams.test.ts`.
4. [x] Page: roster grouped by team, the To picker with teams, a team task shown with its team, checked in a real browser (ADR 0056; Playwright screenshots, since the browser MCP server refused the local URL).
5. [ ] The human sends one real task to a team and watches it.

## As built

Each epic was a task to the running server's `lead` (architect spec, approval by this session as `external:desktop`, builder tests first, reviewer, at most one fix round), then a PR merged here.

| Epic | Task | PR | Cost | Notes |
| --- | --- | --- | --- | --- |
| E1 Team model | `t_e3b86d69` | [#97](https://github.com/AdrianMartinezCode/multi-agent-orchestration/pull/97) | $3.68 | `src/teams.ts`, `teams/dev`, `teams/ml`, facts; one fix round on the ML charter |
| E2 Addressing | `t_161efe4d` | [#98](https://github.com/AdrianMartinezCode/multi-agent-orchestration/pull/98) | $4.20 | `src/address.ts` used by every entry point, schema v13 `team` columns, `addressed_team/1` |
| E3 The lead routes | `t_0da0564f` | [#99](https://github.com/AdrianMartinezCode/multi-agent-orchestration/pull/99) | $3.75 | `src/team-context.ts` (team block in `systemMessage`, all runners), `team_routes/2`, `src/team-list.ts` for `list_agents`, `docs/guides/teams.md`; lead and planner prompts no longer list members |
| E4 The page | `t_d54574cc` | [#100](https://github.com/AdrianMartinezCode/multi-agent-orchestration/pull/100) | $5.69 | `GET /api/teams`, `web/src/teams.ts`, roster grouped by team, team-first pickers, "to <team> via <lead>", task chip; one fix round in `Transcript.tsx` |
| E5 CLI and acceptance | `t_b1f2a29d` | [#101](https://github.com/AdrianMartinezCode/multi-agent-orchestration/pull/101) | $3.20 | `pnpm cli teams [--json]`, `test/acceptance-teams.test.ts` |

Total: $20.52 over five lead tasks (19 subtasks).

Found along the way:

- The reviewer's `bug-hunter` subagent had most Bash calls denied, so it reviewed without grep; worth a look in its rules.
- A reviewer or builder could not open the architect's `runs/<task>/SPEC.md`: it lives in the architect's worktree, so only the text the lead passes on reaches them.
- The running server still has the code from before this iteration: the lead's `create_task` calls were audited `accepts_tasks/2`, not `team_routes/2`, and `team:<id>` addresses need a restart (or `apply_update`).

## Out of scope

- Nested teams, an agent in several teams, team-only entry.
- Team-wide broadcast (`topic:`) and a shared team task board or mailbox.
- Team budgets separate from the lead's.
