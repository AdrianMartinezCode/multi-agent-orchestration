# 0162. Workspace-scoped reach: an agent reaches a plugin's agents only from its own plugin or from a task in the plugin's repo

- Status: accepted. Amends [0154](0154-project-plugins.md) section 10: `'*'` in `accepts_tasks_from` no longer covers every plugin's agents for an agent caller.
- Date: 2026-12-19

## Context

A plugin's agent that lists `accepts_tasks_from: ["*"]` took a task from any core agent, whatever repo the caller worked in ([0154](0154-project-plugins.md) section 10). In a server with several project plugins that lets an agent working on one repo hand work to another repo's agents, and lets the dev lead route a step to a plugin agent unrelated to the task. The human decided that reach follows the caller's own task workspace and nothing else: a `workspace:` argument on `create_task` does not grant reach, and an overlap check is a warning (a later step, not this one).

## Decision

1. **The reach rule.** An agent reaches a plugin agent `To`, by `create_task` or by `send`, only in two cases: it belongs to the same plugin, or it works in a task whose workspace is inside that plugin's repo. The rule covers core agents and agents of other plugins. It applies only when the caller is an agent (`agent/1`), so `human` and `external:*` callers are not limited.
2. **Firm, and before `accepts_tasks/2`.** The rule is `workspace_reach/2`, a firm deny placed before `accepts_tasks/2` in `rules/features/tasks.pl` and before `can_message/2` in `rules/features/messaging.pl`. No `uses(...)` rule and no `accepts_tasks_from` list can loosen it. A team lead's `delegate_team_or` also accepts a plugin agent this rule lets it reach, since the dev lead could otherwise never route a step to one. The onboarder's `delegate_only_or_ask` is unchanged: it asks, and the reach rule still has to allow first.
3. **Which workspace counts.** The workspace of the caller's current task (`Task.workspace`); when the task names none, the agent's default workspace. A turn outside any task has no workspace, so it reaches no plugin agent.
4. **Two new facts, both built in TypeScript.** `plugin_repo(Plugin, Dir)`, one per loaded outside plugin, from the plugin root's `repoDir` ([0154](0154-project-plugins.md) section 2), carried on the agent spec and emitted next to `plugin_of/2`. `acting_workspace(Ws)`, from the new `TaskFacts.workspace`, filled by `taskFacts` from the task chain and, with the default, by `actingWorkspace` for the task facts of a `create_task` and of a `send`. A `send` now gets task facts too; before, only a `create_task` and a `turn` did.
5. **The rule, in `rules/core/reach.pl`.** `workspace_reach(From, To)` holds when `To` is no plugin agent, when both belong to one plugin, or when `To`'s plugin repo contains `acting_workspace`. It sits next to `hands_task/2`. The page that computes `hands_task/2` runs the gate in no thread and no task, so it shows no route from a core agent to a plugin agent. That is accurate for no task: the routes appear when a task in the plugin's repo asks.

## Consequences

An agent working in repo A can no longer create tasks for, or send to, repo B's plugin agents, even when B's agents accept tasks from `'*'`. To use a plugin's agents, work in a task whose workspace is its repo. The onboarder's evaluation tasks keep working: its task workspace is the registered repo. The rules inventory has the new rule (two entries) and the two facts; the store golden's rules hash and the rules golden change for the cases that reach plugin agents. The agent context and `list_agents` still show every plugin agent; filtering them to what the caller can reach is the next step (E2). `test/workspace-reach.test.ts` covers the cases.
