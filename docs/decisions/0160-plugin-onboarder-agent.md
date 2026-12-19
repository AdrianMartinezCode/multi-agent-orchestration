# 0160. A plugin onboarder agent sets up a project plugin, with plugin tools of its own and a gated `land_plugin`

- Status: accepted. Amended by [0164](0164-onboarding-team.md): the agent is now `onboarding-lead`, the lead of team `onboarding`; it routes profiling to `onboard-researcher` and the roster challenge to `advocate` instead of sending scouts itself.
- Date: 2026-12-18
- Amends: [0154](0154-project-plugins.md) (which agent tools may touch plugins)

## Context

Today an outside Claude Code session writes project plugins ([0154](0154-project-plugins.md)–[0157](0157-plugin-first-run-fixes.md)), using the six tools on `/mcp/external`. The human wants a core agent to do it. The agent explores a target repo through `scout`, confirms the scope and a budget with the human, and proposes a very small roster. It writes `.agentbus/` on its own branch, lands it in the target repo's checkout and registers it. The research behind the sizing and the proposal is in [docs/research/plugin-onboarder](../research/plugin-onboarder/README.md).

No existing field covers three things: calling plugin use cases from an agent, fast-forwarding a checkout outside the agent's worktree, and registering a plugin. 0154 also says no agent tool may be named for plugins.

## Decision

1. **A core agent `plugin-onboarder` ("Plugin Onboarder") in no team.**
   - Claude `opus` at `effort: high`, with `max_concurrent_tasks: 1`.
   - It takes tasks from `human` and `external:*` only.
   - It writes only `.agentbus/` in its task worktree.
   - It delegates to `scout` and `researcher`. A task to a plugin agent (`<plugin>.<agent>`) asks at the gate, one approval per task.
2. **The plugin tools are feature tools of the `plugins` feature.** They are not `agent.ts` tools. They are offered only to an agent with the core-only field `manages_plugins: true` (fact `manages_plugins/1`). The field is defined once, in the feature (`frontmatter`, `facts`, `factNames`), following `handles_feedback` ([0126](0126-feedback-on-task-results.md)). Why:
   - the use cases need the registry deps (`pluginsFile`, `store`, `events`, `cancels`). These are now added to the bus tool context on both the native and the agentbus paths, and `ToolContext` stays as it is;
   - a feature tool has a typed gate term (`register_plugin(Repo)`, `land_plugin(Checkout, Branch, Sha)`) that rules, approvals and `gate explain` can read. A `custom_tool` term is opaque.
3. **Which tools it gets.**
   - Allowed: `plugin_format`, `scaffold_plugin`, `validate_plugin` and `list_plugins`.
   - Ask every time: `register_plugin` and `land_plugin`.
   - Not offered: `unregister_plugin`, and anything that touches trust.

   **Amends 0154:** a plugin tool is offered only to an agent with `manages_plugins`, and no agent tool is named for trust.
4. **Landing is a dedicated tool, not Bash.** `land_plugin(branch)` takes everything it needs from the caller's task:
   - the checkout is the workspace the task stored (the repo top it named, [0073](0073-task-workspace.md));
   - the source is the caller's task branch (`worktreeName(agent, thread).branch`).

   `prepare` resolves the branch's sha and puts the checkout, branch and sha into the action. `execute` runs every check again against that sha, so a grant covers that one commit. It refuses, and changes nothing, unless all of these hold:
   - the checkout is on `branch`;
   - `git status --porcelain --untracked-files=all` is empty;
   - the checkout's HEAD is an ancestor of the sha;
   - `git diff --no-renames -z --raw HEAD <sha>` lists at least one path. Every path is under `.agentbus/`. No path is a file the trust hash covers, and no mode is a symlink (120000) or a gitlink (160000).

   Then it runs `git merge --ff-only <sha>` in the checkout. The agent's `bash:` list has no merge, checkout, push, reset or `-C`.
5. **`register_plugin` from this agent accepts only the task's stored workspace.** It refuses any other path, including a worktree.
6. **It writes no plugin code.** It never writes `agent.ts`, `events.json` or rule files, so trust never comes up and stays with the human.
7. **It reads the format live.** Its skills hold only judgement. Every format fact comes from `plugin_format`. A test checks that each rule name the skills mention exists in the catalogue.
8. **Its budget has two phases, under one hard ceiling.**
   - `max_budget_usd: 25` is the only enforced limit. It becomes the task's budget ([0067](0067-delegation-guards.md); a task from the human or an outside caller has no parent). Each run stops at 80% of what is left and keeps the rest for wrap-up ([0079](0079-task-budget-wrap-up.md)).
   - **Profiling** aims for about $5. It runs at most 4 scouts (the `max_open_tasks(4)` limit, at most $1 each by the scout's own cap, so about $4) and about $1 of the agent's own reasoning.
   - After profiling, one `ask_human` confirms the scope (repo parts, agents and team, whether to evaluate) together with a per-tier estimate for the rest: T0 $4, T1 $7, T2 $11, T3 $16. Nothing past profiling is spent before the answer.
   - The profiling target and the estimate are **advisory**: no code enforces them. The agent checks its cost (from the runtime message, [0079](0079-task-budget-wrap-up.md)) at each step. When the cost reaches the confirmed total, it stops with an `ask_human` (continue, narrow or stop). We add no mechanism: a task budget a caller sets does not exist today, and the ceiling already bounds the worst case.

## Consequences

- The change adds one frontmatter field in the `plugins` feature, one feature rule file (`rules/features/plugins.pl`), one catalogue entry (`delegate_only_or_ask`), gate cases, and re-recorded goldens (inventory, rules, definitions).
- A plugin agent that sets `manages_plugins` gets a load error, like the other server-wide fields.
- The bus tool context gains the plugin registry deps and the caller's task workspace.
- The human is asked these times per setup:
  - scope and budget (`ask_human`);
  - the files (`ask_human`);
  - the land (gate);
  - the register (gate);
  - each evaluation task (gate).
- A budget can go past the estimate, but never past the ceiling plus one turn ([0067](0067-delegation-guards.md)).
- Rejected alternatives:
  - `agent.ts` tools: the use cases need the registry deps, and a `custom_tool` term is opaque to the gate;
  - widening `bash:` to `git -C <path> merge --ff-only`: a prefix rule cannot check cleanliness, branch or fast-forward;
  - a team: the work is sequential;
  - a caller-set task budget: it would be a new mechanism for one agent.
