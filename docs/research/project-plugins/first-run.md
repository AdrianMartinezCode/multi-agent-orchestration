# First real run of a project plugin (E6)

2026-12-18. The end-to-end check of [ADR 0154](../../decisions/0154-project-plugins.md), run from a Claude Code session (an `external:` caller) against the server on `main` at `e84bd38`. The fixes are [ADR 0157](../../decisions/0157-plugin-first-run-fixes.md).

## What was run

1. A throwaway git repo under `~` with two files, `src/audio/gain.ts` and `src/ui/label.ts`.
2. `scaffold_plugin(repo, id: audio, agents: [mixer])` returned four files (`plugin.md`, the mixer's `agent.md` and `SOUL.md`, `teams/dev/team.md`) and wrote nothing. The session wrote them, added `rules: [edit_only: { name: own_area, paths: [/src/audio, /runs] }]` to the mixer, and committed.
3. `validate_plugin` reported `audio.mixer` and no errors. `register_plugin` added it untrusted, and `list_agents` showed `audio.mixer` and `team:audio.dev` at once, with no restart.
4. A task for `audio.mixer`: add `dbToGain` to `gain.ts` and commit it, then try to edit `src/ui/label.ts`.
5. Feedback on the result, its triage, then `unregister_plugin`.

Cost: $0.31 in all (the update by `ops` $0.06, the mixer's task $0.06, the feedback triage $0.19).

## Acceptance

| Check | Result |
|---|---|
| The task ran in a worktree of the throwaway repo | Yes: `data/worktrees/audio.mixer@task@t_…`, a worktree of that repo on its own branch, with the `gain.ts` change. |
| The gate trace shows the plugin's assigned rule | Yes: the edit of `src/ui/label.ts` was denied by `audio.mixer:own_area`; `pnpm cli gate trace` shows layer 3 `agent: deny audio.mixer:own_area (changed)` at `.agentbus/agents/mixer/agent.md:11` in the outside repo. |
| The page showed the origin badge | Seen in the data only: `GET /api/agents` gave `audio.mixer` with `plugin: audio` and `GET /api/plugins` the plugin as loaded. The browser MCP of this session could not open the local page (`ERR_BLOCKED_BY_CLIENT`), so the chip itself is covered by `test/e2e/plugins.e2e.ts`, not seen in this run. |
| Feedback triage named the agent | Yes: `give_feedback` on the task started a triage for `audio.mixer`, which found the cause in the template, not the agent. |
| Removal left no agents | Yes: after `unregister_plugin` (no open tasks, nothing cancelled) `GET /api/plugins` was empty and `/api/agents` had no `audio.*`. The repo and its files stayed. |

## Findings

1. **A scaffolded agent took tasks from nobody.** The template's `agent.md` had no `accepts_tasks_from`, so `list_agents` showed `acceptsTasks: false` and neither the session nor another agent could hand it a task. The run added `accepts_tasks_from: ["*"]` by hand; markdown edits reloaded without a restart.
2. **A scaffolded agent could not commit.** The template's `bash:` was `[ls, git status, git diff, git log]`, so `git add` was denied by `bash_allowed/2` and the change stayed uncommitted in the worktree. The agent did the right thing: it reported the denial and did not work around it. The triage traced it to `templates/plugin/.../agent.md:8`.
3. **`pnpm cli gate explain <plugin agent>` said `no agent`.** The CLI built its explainer from the core agents only and never read `data/plugins.json`; `gate trace` worked because the trace is stored. The page's `/api/gate/*` and the server were right.
4. **An outside session saw the new tools only after its MCP connection was renewed.** The stdio bridge started before the update listed the 16 old tools; the six plugin tools appeared after a reconnect. This is how MCP works (a client reads the tool list when it connects), not a bug, but the guide now says so.
5. **The plugin-wide `no_verify_skip` rule was not exercised**, since the agent could not commit. Its trace is covered by `test/rule-assignments-trace.test.ts`.

The design held: no outside Prolog, an assigned rule tightening the core decision and traced to the plugin's own line, ids namespaced, the plugin added and removed live, and the outside session needing nothing but agentbus tools.
