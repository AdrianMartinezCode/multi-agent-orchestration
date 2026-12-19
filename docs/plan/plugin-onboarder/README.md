# Plan: the plugin onboarder agent

Design: [ADR 0160](../../decisions/0160-plugin-onboarder-agent.md). Research: [plugin-onboarder](../../research/plugin-onboarder/README.md). Each epic is one branch and leaves `pnpm check` green.

## E1. Plugin tools for agents, gated (branch `claude/plugin-onboarder-e1-tools`)

This epic adds `manages_plugins`, the plugin tools for agents, `land_plugin` and the `delegate_only_or_ask` catalogue entry. No agent uses them yet.

- **Context.** `ActContext` (`src/core/app/act.ts:34`) gets two optional fields:
  - `plugins`: the registry deps that `registryDeps` builds (`src/features/plugins/adapters/mcp.ts:65`): file, serverRoot, store, clock, events and cancels;
  - `task`: the caller's current task, with its `id` and its stored `workspace`.

  Both are filled on the native path (`src/core/app/runners/native.ts`) and on the agentbus path (`src/adapters/mcp/server.ts:80-97`).
- **Field.** `src/features/plugins/app/field.ts` is new and copies `src/features/feedback/app/field.ts`. It holds `MANAGES_PLUGINS` and `pluginsFacts`. `src/features/plugins/index.ts` gets `tools`, `frontmatter`, `facts` and `factNames: ["manages_plugins"]`. There are no edits to `agent-config` or `swipl/facts.ts`.
- **Load error.** `src/adapters/definitions/plugin-checks.ts:13` adds `manages_plugins` to `SERVER_WIDE`. The text in `src/features/plugins/domain/format.ts:105,117` and `docs/guides/plugins.md` lists it.
- **Tools.** `src/features/plugins/app/tools.ts` is new. It holds six `FeatureTool`s, each with `offered: managesPlugins` (copies `offered: handlesFeedback`, `src/features/feedback/app/tools.ts:148`). The argument helpers (`text`, `absolute`, `refusing`) move to one module that `adapters/mcp.ts` also imports.
- **`land_plugin`.** `src/features/plugins/app/land.ts` is new and works as ADR 0160 point 4 describes.
- **`register_plugin`.** Its `prepare` refuses any repo other than `ctx.task.workspace`.
- **Rules.** `rules/features/plugins.pl` is new and copies `rules/features/feedback.pl`. `plugins` is added to `feature_order/1`.
- **Catalogue.** `rules/lib/delegation.pl` and `rules/lib/catalogue.json` get `delegate_only_or_ask(Name, Agents)`. It denies a task to an agent outside `Agents` unless the id has a `.`, and it asks when the id has a `.`. The ask form copies `rules/lib/heldout.pl:23`.
- **0154 amended.** Add one line under its status: "Amended by 0160".

Acceptance:
- An agent without the field sees none of the six tools. With the field it sees all six, and never `unregister_plugin`.
- The gate cases give allow, ask or deny as specified. `pnpm cli gate explain` names `rules/features/plugins.pl`.
- `land_plugin` refuses in each of these cases and changes nothing:
  - the checkout is dirty, an untracked file included;
  - the checkout is on another branch;
  - the land is not a fast-forward;
  - a path is outside `.agentbus/`;
  - a file is covered by the trust hash;
  - a path is a symlink or a gitlink;
  - the diff is empty;
  - the caller's task branch is missing;
  - the branch moved after `prepare`.
- These are rewritten or re-recorded:
  - `test/plugins-api.test.ts:177`, rewritten: plugin tools only for `manages_plugins` agents, no tool name matching `/trust/`;
  - `test/features/registry.test.ts:52`;
  - `test/features/definitions-golden.json`;
  - the inventory and the rules golden.
- ADR 0160 is committed as accepted, under the next free number on `origin/main`.

## E2. The plugin onboarder agent (branch `claude/plugin-onboarder-e2-agent`)

The epic adds these files:
- in `agents/plugin-onboarder/`: `agent.md`, `SOUL.md`, `rules/onboard-only.pl` and five skills under `skills/` (`repo-profiling`, `roster-sizing`, `proposal`, `plugin-writing`, `evaluation-planning`, each a `SKILL.md`);
- `test/plugin-onboarder-skills.test.ts`;
- `docs/research/plugin-onboarder/README.md`;
- a short section "Asking the plugin onboarder" in `docs/guides/plugins.md`.

Acceptance:
- `test/agents-folder.test.ts` passes, and so does the skills test.
- The gate cases for the agent:
  - it may edit `.agentbus/x` in its worktree, and may not edit `src/x` or `runs/x`;
  - a task to `scout` or `researcher` is allowed, a task to `demo.dev` asks, a task to `builder` is denied;
  - `git push`, `git merge` and `git checkout` are denied.
- Dropped: the scripted run that costs nothing (in the style of `pnpm sandbox:tasks`) reaching the first `ask_human`. The E3 real run covers it.

## E3. First real run on a throwaway repo (branch `claude/plugin-onboarder-e3-first-run`)

Status: done 2026-12-19. Notes: [first-run](../../research/plugin-onboarder/first-run.md); fixes: [ADR 0161](../../decisions/0161-plugin-onboarder-first-run-fixes.md). Of the acceptance items, "evaluation runs once with evaluate and once without" is half met (only "evaluate" ran) and the tier estimates are not revised from one run; both are in the note under "Untested".

- The human creates a small throwaway git repo (a toy web service with a test command), gives the onboarder a task that names it, and answers the asks.
- The notes go in `docs/research/plugin-onboarder/first-run.md`, with generic names only. Fixes found go in their own ADR, as 0157 did.

Acceptance:
- The plugin is landed by fast-forward, validates, is registered and is listed.
- The checkout gains exactly one commit, and it touches only `.agentbus/`.
- The notes record the profiling cost, the total cost against the confirmed estimate, and the number of asks.
- Evaluation runs once with "evaluate" and once without.
- The tier estimates are revised in the research note.

## Later (not planned)

- Replay merged commits that added a failing-then-passing test: "given this change description, list the files you would change and the test that proves it", graded by overlap with the real diff. This was cut from v1 evaluation.
- A task budget that a caller sets or raises, if the advisory estimate proves too loose in practice.
