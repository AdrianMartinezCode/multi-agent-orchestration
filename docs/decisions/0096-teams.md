# 0096. Teams of agents with a lead

- Status: proposed
- Date: 2026-12-09

## Context

The human asked for teams: agents grouped into a team or in none, each team with a lead that routes what reaches the team to its members, and consumers (the human, outside sessions) and internal agents able to address either a team or a single agent. Two teams to start, software development and machine learning; `ops` stays outside. The page should show teams ([plan](../plan/iteration-12/README.md)).

Two agents already act as team leads: `lead` and `ml-planner` only hand steps to other agents with `create_task` and wait for the results ([0076](0076-dev-agent-roster.md), [0087](0087-ml-agent-roster.md)). Their member lists are written by hand in their prompts and in `agents/lead/rules/flow.pl`. Callers have to know that "the dev flow" means `lead`.

Frameworks model a team the same way in most respects ([research](../research/teams/README.md)): a team is declared in one place with its members and a supervisor or manager; callers address the team and the supervisor decides which member works; results go back through the supervisor.

## Decision

- **A team is a folder** `teams/<id>/team.md`, versioned like an agent folder and re-read on every load. Frontmatter: `name`, `description` (one line, like an agent's), `lead` (an agent id), `members` (agent ids). The body is the team charter: how the lead should route, shown to the lead every turn.
- **One team per agent.** The lead counts as a member. An agent listed by two teams, an unknown agent, or a lead missing from `agents/` is a load error for that team, shown like a broken agent folder. `AgentSpec` gains `team` and `teamRole: lead | member`, derived from the team files; `agent.md` has no team field.
- **`team:<id>` is an address.** Wherever an agent id is accepted (a human post, `send_message`, `create_task` from an agent or an outside session, `pnpm cli send`), `team:<id>` resolves to the team's lead before the gate. The message or task stores the address it came in on (`team` column on `messages` and `tasks`, schema v13), so the page can show "to Software development via lead". The lead's `accepts_tasks_from`, budget, concurrency and the delegation guards apply unchanged: the lead is the agent doing the work.
- **Gate facts** `team/1`, `team_lead/2`, `team_member/2` come from the team files, and `addressed_team/1` from the action. New rule `team_routes/2`: a lead may hand tasks to its own members. Agents' own `restrict/3` still only tightens ([0083](0083-agent-rules-restrict-only.md)).
- **The lead's context lists its team**: the charter and each member with its description, built from the files, so prompts no longer name members by hand.
- **Members stay directly addressable**, each under its own `accepts_tasks_from`. Cross-team work is a task: to a member (the ML planner asks `reviewer`) or to a team (`team:dev`).
- **`list_agents` returns teams** (id, name, description, lead, members, whether the caller may send to it) and each agent's team, so outside sessions can pick a team.
- **The page groups agents by team** in the rail and offers teams first in the "To" picker; a message or task addressed to a team shows the team. The page reads teams from `GET /api/teams`; `/api/agents` entries carry `team` and `teamRole`.
- Starting teams: `dev` (lead `lead`: `scout`, `architect`, `builder`, `reviewer`, `debugger`) and `ml` (lead `ml-planner`: `data-generator`, `data-curator`, `ml-engineer`, `model-evaluator`). `ops` and `researcher` are in no team.

## Alternatives considered

- **A `team:` field in each `agent.md`.** Spreads one decision (who is in the team, who leads) over many files and still needs one place to name the lead.
- **A team as a new runtime object** (its own queue, shared board or group chat, as in AutoGen group chats or Claude Code agent teams). Our queue, tasks and threads already carry the work; a shared board and broadcast are deferred until a run needs them.
- **Only the lead reachable from outside.** Safer against bypassing the lead, but the human asked to address single agents too, and `scout` or `reviewer` alone are useful. A team-only entry can come later as a team setting.
- **An agent in several teams.** `reviewer` serves both flows, but direct tasks already allow that; several teams make "whose lead routes this" ambiguous.

## Consequences

- Callers can say "the dev team" without knowing which agent leads it, and a team's lead can change by editing one file.
- The lead is a single entry point and can become a bottleneck; its `max_concurrent_tasks` now limits the whole team's intake.
- Every place that takes an agent id must also take `team:<id>`; an entry point that forgets would say "unknown agent".
- Nested teams, several teams per agent, team-only entry, team budgets and team broadcast stay out.
