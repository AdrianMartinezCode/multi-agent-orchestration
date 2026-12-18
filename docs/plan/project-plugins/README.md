# Plan: project plugins

Decision: [ADR 0154](../../decisions/0154-project-plugins.md). Research: [docs/research/project-plugins](../../research/project-plugins/README.md). Status: accepted, not built.

Each epic is one builder task on its own branch, leaves `pnpm check` green, and gets its own ADR only if it changes a choice in ADR 0154. The examples use a small `audio` project. Constraint: one plugin per repo.

## Dependencies

```
E0 ───────────────────┐
                      v
E1a ─> E1b ─┬────────> E4 ──────────┐
            └─> E2 ─┬─> E3 ─────────┼─> E6
                    └─> E5 ─────────┘
```

- Independent: **E0** and **E1a** (start in parallel).
- E1b needs E1a. E2 needs E1b. E4 needs E0 and E1b (not E2: its checks are loader errors, which E1b and E4 produce; `validate_plugin` only shows them later). E3 needs E2. E5 needs E2 (origin data from `list_plugins`/`list_agents`), designed by the `ui` team and can be designed while E2 is built. E6 needs E3, E4, E5.

## Target layout in an outside repo

```
<repo>/.agentbus/
  plugin.md                 # frontmatter: id, name, version, description, contributes, rules, workspaces
  agents/<name>/            # agent.md, SOUL.md, skills/, subagents/, knowledge/ (no rules/*.pl)
  teams/<name>/team.md      # lead and members from this plugin; may have rules:
  workflows/<name>/         # as today
  shared/skills/<name>/     # referenced as shared:<plugin>.<name> (core ones stay shared:<name>)
  shared/...                # code imported by an agent.ts (pinned by the trust hash)
```

`plugin.md` example:

```markdown
---
id: audio
name: Audio project agents
version: 0.1.0
rules:
  - no_verify_skip: { strength: firm }
workspaces: [.]        # relative to the repo (repoDir); default the repo itself
---
Agents that work on the audio project: a mixer that changes DSP code and a reviewer.
```

## Load errors (one list, used by E1b, E2, E4, E5)

A load error names file and field, affects only the entity or plugin that has it, and leaves core and other plugins loading:

- a `.pl` file anywhere under the plugin;
- `manages_tasks`, `handles_feedback` or `claude_memory` in a plugin agent;
- a `workspace`/`workspaces` entry outside the manifest's `workspaces`;
- a team member (or lead) from another plugin or from core;
- a skill reference to another plugin's shared skill;
- `capabilities: [devserver]` (decided: no outside plugin runs a devserver);
- `runner: code` (and any `agent.ts`) while the code is untrusted or its hash is stale; its `events.json` is ignored then. The plugin's other parts keep working;
- an `agent.ts` (or a file it imports) that imports anything outside `.agentbus/`, such as `../src/x.ts`, with a non-literal or dynamic `import()`, or with a bare package specifier (`node:*` is allowed; decided); this is an error even when the plugin is trusted, so no unpinned code can run;
- a `rules:` entry with an unknown rule, a parameter the catalogue does not declare or of the wrong type, or `strength: invariant` on an ask rule (E4);
- a reserved or duplicate plugin id.

## Id checks (the widening E1b makes, by kind)

Lines at commit `1e48682`, each verified in the code. Widen only *widen*; the rest stay plain and the loader adds the `<plugin>.` prefix.

| Kind | File:line | Change |
|---|---|---|
| Agent id exists | `src/adapters/definitions/definitions.ts:20` (`hasAgent`, `[\w-]+`) | widen; `<plugin>.<name>` routes to the plugin's folder |
| Workflow step `agent:` | `src/core/domain/workflows/workflow.ts:132` (`NAME`, line 18) | widen with an agent regex of its own (it uses the workflow-name regex today) |
| Team lead and members | `src/core/domain/team.ts:94` (`PLAIN`, line 27) | widen |
| Adaptive `planner:` | `src/core/domain/workflows/adaptive-settings.ts:128` (`ID`, line 17) | widen (`sizes`, line 111, stay plain) |
| Event `to` | `src/core/domain/sources.ts:76` (`NAME`, line 25) | widen with an agent regex; without it a trusted plugin agent's `events.json` never loads |
| Workflow reference (agent and team `workflows:`) | `src/core/domain/agent-config/fields.ts:170`, `src/core/domain/team.ts:115` | widen; short name resolves plugin first, then core |
| Skill reference | `src/adapters/definitions/skills.ts:20` | accept `shared:<plugin>.<name>` for the agent's own plugin; `skills.ts:48` name check stays on the plain folder name |
| Team id, workflow name (folders) | `team.ts:62`, `workflow.ts:177` | stay plain; loader prefixes |
| Event name | `sources.ts:25` at lines 47 and 71 | stays plain; split `NAME` into an event-name pattern and an agent-id pattern |
| Subagent file name | `src/adapters/definitions/subagents.ts:110` | stays plain (a file name, not an agent id) |
| Agent folder | `agents.ts:48` | stays plain |

## E0. Rule catalogue data

Write `rules/lib/catalogue.json`: one entry per `lib_restrict/5` rule (`no_delegation`, `delegate_only`, `delegate_team_or`, `edit_only`, `no_edit`, `no_verify_skip`, `no_heldout`, `search_scope`, `heldout_ask`, `local_pages`, `local_pages_and_mockups`) with its parameters (name and type: `name`, `agents`, `paths`), the decisions it can give, the strengths it allows (`invariant` only for deny-only rules) and one sentence of meaning. Outline `docs/guides/rule-catalogue.md` (written fully in E4).

Acceptance:
- A test fails when a `lib_restrict/5` head in `rules/lib/*.pl` has no catalogue entry, or an entry names no head.
- A test turns each entry with sample parameters into its `uses(...)` term and the term equals what `agents/*/rules/*.pl` use today (for example `edit_only: { name: own_area, paths: [/ml/data, /runs] }` gives `uses(edit_only(own_area, ['/ml/data', '/runs']))`).
- No `.pl` file changes.

## E1a. Plugin roots (refactor, no behaviour change)

Introduce `PluginRoot` in the definitions port with three named roots (research, section 1): `definitionsDir`, `repoDir`, `serverRoot`; for core all three are today's `dirname(agentsDir)`. Map each current site to exactly one:

| Site | Root |
|---|---|
| `src/adapters/definitions/agents.ts:81` for `workflowFields`, team fields (`dirname(this.dir)`) | `definitionsDir` |
| `agents.ts:102-107` (`projectPath(root, workspace/workspaces)`) | `repoDir` |
| `agents.ts:94` (`readUser`, `user/USER.md`) | `serverRoot` |
| `src/adapters/definitions/workflow-listing.ts:45` | `definitionsDir` |
| `src/core/domain/team.ts:30` (`teamsDirFor`, used by `src/main/deps.ts:61`) | `definitionsDir` |
| `src/core/domain/skills.ts:11` (shared skills plugin) | `definitionsDir` |
| `src/features/workflows/app/tool.ts:36` | `definitionsDir` |
| `src/main/deps.ts:34`, `src/main/stack.ts:147` (`rules/`) | `serverRoot` |
| `src/main/stack.ts:123` (`config/events.json`) | `serverRoot` |
| `src/adapters/claude/instances.ts:14` (`data/worktrees`) | `serverRoot` |

No second plugin exists yet, so nothing behaves differently.

Acceptance:
- `test/rules-golden.test.ts` and every existing golden file pass unchanged.
- `pnpm check` green; a test (or the type of `PluginRoot`) shows every site above reads one named root and none calls `dirname(agentsDir)` itself.

## E1b. Outside plugins: manifest, ids, namespacing, fixture plugin

Parse `.agentbus/plugin.md` (`yaml`, split of ADR 0011, errors name file and field). Load agents, teams, workflows and shared skills from every root given to the stack (a list; E2 supplies it from the registry). Plugin entities get `<plugin>.<name>`; short names in frontmatter resolve plugin first, then core. Widen the id checks listed above by kind. Skills are namespaced (`shared:<plugin>.<name>`, core `shared:<name>`, no overriding). Default `workspace` is the plugin's `repoDir`; `workspaces` must lie inside the manifest's. Implement the load-error list above, including the trust hash (pinned code only: `agent.ts`, what it imports inside `.agentbus/`, `events.json`; the registry field `trusted_hash` is supplied by E2, here a test passes it in). Add a `plugin_of/2` fact and `plugin` on `AgentSpec`.

Acceptance:
- `test/rules-golden.test.ts` and every existing golden file pass unchanged.
- A fixture plugin `test/fixtures/plugins/audio/.agentbus/` (two agents `mixer` and `reviewer`, team `dev` with lead `mixer`, one workflow, one shared skill) loads as `audio.mixer`, `audio.reviewer`, `team:audio.dev`, its workflow (folder `change`) as `audio.change`, and its shared skill (folder `eq`) as `audio.eq`.
- `test/agents-folder.test.ts` runs its checks over core and the fixture plugin's agents.
- A plugin agent can be a team lead or member, a workflow step's `agent:`, an adaptive `planner:` and an event's `to`, each with its `audio.` id (one test per id kind in the table).
- Fixture variants fail to load with a named error: a `rules/x.pl` file, `manages_tasks: true`, a workspace outside the repo, a team member from core, `runner: code` untrusted, `runner: code` with a stale hash (hash from before an edit), a `devserver` capability, and an `agent.ts` that imports `../../../src/x.ts` outside `.agentbus/` (with the plugin trusted: still an error). Each failure leaves core and other plugins loading; where the error is about code, the plugin's markdown-only agents still load.
- Editing a markdown file or a file outside the hashed set of the trusted fixture does not change the hash; editing `agent.ts`, an imported `.agentbus/shared` file or an `events.json` does.
- A plugin skill `shared/skills/<name>` with the same folder name as a core shared skill loads as `audio.<name>` and `shared:<name>` in a core agent and in a plugin agent still resolves to the core skill.
- `audio.mixer`'s `can_message: [reviewer]` resolves to `audio.reviewer`; `[researcher]` resolves to core `researcher`.
- An event of `audio.mixer` named `tick` is `audio.mixer.tick` and splits back to agent `audio.mixer`, name `tick`.
- Memory for `audio.mixer` lands in `data/memory/audio.mixer/` under the server root, and a task branch is `agent/audio.mixer@<thread>`; worktrees land under the server's `data/worktrees`, not in the plugin's repo.

## E2. Registry, hot add and remove, CLI

`data/plugins.json` (git-ignored) with `{ id, path, enabled, trusted_hash, workspaces, added_at }`, read on every load, atomic writes. New feature module `src/features/plugins/` (ADR 0128/0130 slots) with the use cases `register`, `unregister`, `enable`, `disable`, `trust`, `untrust`, `list`, `validate`. `register` is the one use case behind `plugins add` and `register_plugin`: it refuses a path that is not a git repo or lies outside the human's home folder (`~`), and registers untrusted, with workspaces limited to the repo; no override flag. `trust` computes the hash of the pinned code, prints the files and the hash, and stores it; `list` reports `trust: none | current | stale`. Its mtime and the plugins' rule-bearing files join the rules signature in `swipl/rules.ts`. A registry write emits `plugins_changed` on the live events. CLI: `pnpm cli plugins [--json]`, `plugins add <repo> [--workspace <dir>]...`, `plugins remove <id> [--force]`, `plugins enable|disable <id>`, `plugins trust|untrust <id>`, `plugins validate <repo|id>`. API: `GET /api/plugins`.

Acceptance:
- With `serve` running, `plugins add <fixture>` makes `audio.mixer` appear in `list_agents` and take a task without a restart; `plugins remove audio` makes it unknown on the next call.
- `plugins remove` with an open task for `audio.mixer` exits 1 and lists the task; with `--force` the task ends cancelled with `plugin removed` and its subtasks are cancelled too.
- A second `plugins add` of another repo with id `audio` is refused; a path that has no `.agentbus/plugin.md` is refused with the reason; a path that is not a git repo or is outside `~` is refused with the reason.
- `trust` is not reachable from any HTTP or MCP route (a test lists the routes and tools).
- After `plugins trust audio`, editing a markdown file of the plugin or any file outside `.agentbus/` leaves `trust: current` and nothing changes; editing an `agent.ts` makes it `stale` and the code agent unknown until `plugins trust audio` runs again, while the plugin's other agents keep answering.
- A moved or deleted repo shows in `plugins` as broken with its path and loads nothing.
- Sandboxes (`pnpm sandbox*`) use their own `data/` folder and see no plugins of the main server.

## E3. Agentbus actions, scaffold template, `orchestrate` skill

Six tools in the `plugins` feature's `external` slot, listed by the stdio bridge, each description saying when to use it, and each with its CLI command:

| Tool | CLI | Use it when |
|---|---|---|
| `plugin_format` | `plugins format [--json]` | before writing or editing a plugin by hand: returns the layout, manifest fields, load errors, frontmatter limits and the rule catalogue |
| `scaffold_plugin(repo, id, agents?)` | `plugins scaffold <repo> --id <id>` (writes) | starting agents for a repo that has none: returns the template files with paths; you write them, then call `validate_plugin` |
| `validate_plugin(repo or id)` | `plugins validate <repo\|id>` | after any edit to a plugin, before registering, or when an agent of it behaves unexpectedly: errors by file and field, without registering |
| `register_plugin(repo)` | `plugins add <repo>` | once a plugin validates: adds the repo to this server, untrusted, workspaces limited to the repo; needs no confirmation on the page |
| `unregister_plugin(id, force?)` | `plugins remove <id> [--force]` | to remove a repo's agents; says which open tasks stop it, `force` cancels them |
| `list_plugins()` | `plugins [--json]` | to see which repos are loaded, their agents, trust state and errors |

The template lives in `templates/plugin/.agentbus/` (one example agent with `SOUL.md`, a team, a `rules:` example). Rewrite `plugin/skills/orchestrate/SKILL.md` to drop the hard-coded roster (read `list_agents`) and add a "new project" section: `scaffold_plugin`, write, `validate_plugin`, `register_plugin`. Re-zip with `pnpm skill:zip`.

Acceptance:
- A test validates `templates/plugin/` as a plugin with no errors.
- `scaffold_plugin` returns files only and writes nothing (test checks the target folder stays empty).
- `plugins format [--json]` prints the same content as `plugin_format` (a test compares them).
- An `external:<name>` session can call all six without a confirmation on the page; `register_plugin` of a repo outside `~` or not a git repo is refused.
- The stdio bridge's golden tool list includes the six tools (re-recorded on purpose).
- `SKILL.md` names no agent ids.

## E4. Declarative rule assignment, gate, inventory, trace

`rules:` in `plugin.md`, `team.md` and `agent.md` (core may use it too). The loader validates each entry against `rules/lib/catalogue.json` (name, declared parameters, each value's type), builds `uses/1` or `uses/2` clauses **only from the validated values as quoted Prolog terms (`~q`), never by pasting YAML text**, and consults them into `agent:<id>` / `team:<id>` (plugin-wide entries into every member agent's module). `rules/inventory.json` records each assignment with its source file (`.agentbus/plugin.md`, `.../agent.md`) and plugin. Gate traces show the rule as `audio.mixer:own_area` with its source. Write `docs/guides/rule-catalogue.md`.

Acceptance:
- Golden: `audio.mixer` with `edit_only: { name: own_area, paths: [/src/audio, /runs] }` is denied an edit to `/src/ui/x.ts` as `audio.mixer:own_area` and allowed `/src/audio/eq.ts`.
- A plugin-wide `no_verify_skip: { strength: firm }` denies `git commit --no-verify` to every agent of the plugin.
- An unknown rule name (`no_such_rule`) or a bad parameter is a loader error naming file and field and denies every action of that plugin's agents as `rules_error`; core and other plugins decide as before.
- A hostile parameter (for example a `name` or a path of `/a'])). rule(_, allow, default, x). x(['`, and a value starting with `:- `) is a loader error; the test reads the text handed to `consult` and shows that no `rule/4` clause and no directive was ever consulted, and that the same agent's other decisions are unchanged.
- `strength: invariant` on `heldout_ask` (an ask rule) is a load error.
- The inventory test (`test/rules-inventory.test.ts`) passes with the fixture assignments recorded, and its no-loosening check covers them.
- `pnpm cli gate` on an `audio.mixer` action prints the assigned rule's source.

## E5. Origin on the page (via the `ui` team)

The `ui` team designs and checks; builder builds. Scope: an origin badge (plugin id; none for core) on agent cards, task rows, thread headers and the agent details panel; the Agents tab groups by plugin, then by team (ADR 0102); a broken plugin shows its errors and a stale trust shows as "code off: run `plugins trust`"; live refresh on `plugins_changed`. Contract types gain `plugin?: string` on agents.

Acceptance:
- `pnpm sandbox:demo` seeds the fixture plugin; a screenshot shows the `audio` group with its two agents and badges on a task row and a thread.
- Core agents show no badge and stay where they are.
- A broken fixture plugin shows its error in the Agents tab.
- Browser check per ADR 0056; `pnpm test:e2e` passes.

## E6. End-to-end with a throwaway repo

Done 2026-12-18: [first-run](../../research/project-plugins/first-run.md), fixes in [ADR 0157](../../decisions/0157-plugin-first-run-fixes.md).

In a new git repo under `~` (not this one): from a Claude Code session, `scaffold_plugin`, write the files, `validate_plugin`, `register_plugin`; hand `audio.mixer` a small task; watch it in the page; give feedback; `unregister_plugin`. Record cost and findings in `docs/research/project-plugins/first-run.md` and the fixes in a new ADR.

Acceptance:
- The task ran in a worktree of the throwaway repo, the gate trace shows the plugin's assigned rules, the page showed the origin badge, feedback triage named `audio.mixer`, and removal left no agents of it in `list_agents`.

## Docs (in the epic that changes the behaviour)

- `docs/guides/plugins.md` (E2, extended in E3): layout, manifest, CLI, agentbus tools, trust, removal, the load-error list.
- `docs/guides/adding-an-agent.md` (E1b): adding an agent inside a plugin, the frontmatter limits, namespaced skills; the `add-agent` skill follows.
- `docs/guides/rule-catalogue.md` (outline E0, full E4).
- Root `README.md`: one line on plugins (E3).
- `CLAUDE.md` status section and `docs/architecture.md` (E1a, E2).

## Decided by the human (2026-12-18)

1. Trust pins a hash of `.agentbus/**/agent.ts`, the `.agentbus/` code it imports and `.agentbus/**/events.json` only; markdown reloads without trust; a changed hash turns that code off until `plugins trust <id>`; an `agent.ts` importing outside `.agentbus/` is a load error (E1b, E2).
2. `register_plugin` from an outside session needs no confirmation on the page (E2, E3).
3. `'*'` in `accepts_tasks_from` keeps covering other plugins' agents; `'<plugin>.*'` only when a real case needs it.
4. Skills are namespaced (`<plugin>.<name>`); a plugin never overrides a core skill; default agents keep the default skills (E1b).
5. One plugin per repo for now (a constraint).
6. `devserver` in an outside plugin is a load error: its command is in markdown, outside the trust hash, and the hash is not extended to it (E1b).
7. A bare package import in an outside `agent.ts` is a load error: packages sit outside `.agentbus/`, so outside the hash. `node:*` is allowed (E1b).
8. Registering a repo outside the human's home folder, or a path that is not a git repo, is refused with no override flag (E2).

No open questions remain.
