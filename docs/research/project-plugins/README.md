# Project plugins: outside repos bring their own agents

Research for Epic 0 (2026-12-18). Decision: [ADR 0154](../../decisions/0154-project-plugins.md). Plan: [docs/plan/project-plugins](../../plan/project-plugins/README.md).

## The ask

Another repo (say a small `audio` project) should carry its own small team of agents, their workflows, skills and rule assignments, and this one local server should load it as a *plugin* that can be added and removed without a restart. An agent from a plugin must look and behave exactly like one defined here. Plugins never ship Prolog; they *assign* rules from a catalogue of what this repo already defines, and only to tighten.

## Decided by the human (2026-12-18)

These replace the questions and recommendations of the first draft; the ADR cites them in its Decision.

1. **Trust pins the plugin's runnable code only.** The hash covers `.agentbus/**/agent.ts`, the code under `.agentbus/` that those files import (normally `.agentbus/shared/**`) and `.agentbus/**/events.json`. Nothing else in the repo is hashed, so changes elsewhere never ask for trust again. Markdown in `.agentbus/` (agents, skills, workflows, `rules:` lists) reloads on its own, without trust. When the hash changes, that code is off until `pnpm cli plugins trust <id>` runs again; the plugin's other parts keep working. An `agent.ts` that imports anything outside `.agentbus/` (for example `../src/x.ts`) is a load error, so no unpinned code can run.
2. **`register_plugin` from an outside session needs no human confirmation on the page.**
3. **`'*'` in `accepts_tasks_from` keeps covering other plugins' agents.** A `'<plugin>.*'` form is added only when a real case needs it.
4. **Skills are namespaced; a plugin never overrides a core skill.** A plugin's shared skills are `<plugin>.<name>`. Default agents always keep the default skills.
5. **One plugin per repo for now.** A constraint, not a question: a repo has one `.agentbus/` and one `plugin.md`.

## What the code does today (read, not assumed)

- **One project root, in three roles.** `--agents <dir>` (default `agents/`) and its siblings `teams/`, `workflows/`, `rules/`, `shared/`, `user/` form the only root (`src/main/cli-main.ts:299`, `src/main/stack.ts:103-117`). `dirname(agentsDir)` is taken as "the root" at the sites below, but they use it for three different things, which for core are the same folder and for a plugin are not:
  - *Definitions dir* (where `agents/ teams/ workflows/ shared/` sit): `src/adapters/definitions/agents.ts:81` for `workflowFields`, `workflow-listing.ts:45`, `src/core/domain/team.ts:30` (`teamsDirFor`, used by `src/main/deps.ts:61`), `src/core/domain/skills.ts:11` (the shared skills plugin), `src/features/workflows/app/tool.ts:36`.
  - *Repo dir* (what `workspace:` and `workspaces:` are relative to): `agents.ts:102-107` through `projectPath(root, ...)`.
  - *Server root* (this server's data, rules, config, user): `agents.ts:94` (`user/USER.md`), `src/main/deps.ts:34` and `stack.ts:147` (the `rules/` folder), `stack.ts:123` (`config/events.json`), `src/adapters/claude/instances.ts:14` (worktrees in `data/worktrees`).
- **No cache, no watching.** `loadAgents`/`loadSpecs` read the folder on every call (`agents.ts:163-188`); edits apply on the next turn. Only the Prolog rules re-consult, on a change of their files' signature (`src/adapters/swipl/rules.ts:49-57`). So hot add and remove of *definitions* costs nothing: a loader that also reads a registry on each call sees a new plugin at once. Only the rules signature must include the registry and the plugins' rule-bearing files.
- **Ids and where they are checked** (see the table in section 2). An agent id is its folder name (`agents.ts:48`). Ids become Prolog atoms (quoted already, since `ux-evaluator` has a dash), module names `agent:<Id>` and `team:<T>` (`rules/core/gate.pl:134-140`), rule names `<Id>:<N>`, memory folders `data/memory/<id>` (`memory/app/names.ts:12`), branches `agent/<agent>@<thread>` and worktree folder names, URL segments on the page (`/api/agents/:id`). `swipl/entities.ts:49` accepts `[\w:.\-]` in rule names.
- **Workspaces.** `workspace:`/`workspaces:` resolve against the repo dir (`agents.ts:102-107`, `workspace.ts:12-16`), become `workspace_root/2` facts (`swipl/facts.ts:99`) and are checked by the firm `workspace_allowed/2` and `edit_in_workspace/2` (`gate.pl:123-124`, `rules/features/tasks.pl:18-20`).
- **Rules are already declarative at the edge.** Every agent and team rule file in the repo is one or two `uses(...)` lines (`git grep "uses(" agents teams`): `uses(no_delegation)`, `uses(edit_only(own_area, ['/ml/data', '/runs']))`, `uses(no_verify_skip, firm)`. `uses/1,2` are tighten-only by construction (`gate.pl:212-227`: a library candidate is `tighten`, entering only when stricter); an unknown library rule throws `unknown_library_rule`, which becomes an `invariant` deny named `rules_error` for that level (`gate.pl:204-207`). `rules.ts:89-101` fails closed per agent and per team. The rule files are *consulted* (`M:consult(File)`, `src/adapters/swipl/engine.ts:93-123`), so whatever text reaches a consulted file is executed by Prolog, including directives (`:- ...`) and extra `rule/4` clauses.
- **The library** (`rules/lib/*.pl`, heads `lib_restrict/5`): `no_delegation`, `delegate_only(Name, Agents)`, `delegate_team_or(Name, Agents)`, `edit_only(Name, Paths)`, `no_edit(Name)`, `no_verify_skip`, `no_heldout`, `search_scope`, `heldout_ask`, `local_pages(Name)`, `local_pages_and_mockups(Name)`.
- **Task guards** (`rules/features/tasks.pl:8-33`): `accepts_tasks_from` with `'*'` and `'external:*'`; a lead routes to members of its team; depth, cycle, open-task and budget limits apply to everyone. `can_message` in `rules/features/messaging.pl:7`, `reachable/2` in `rules/core/reach.pl`.
- **Agentbus tools** are registered per feature in `externalParts` (`src/adapters/mcp/external.ts:30-54`, `src/features/registry.ts`); the stdio bridge lists every feature's external tools (ADR 0141). The `orchestrate` skill (`plugin/skills/orchestrate/SKILL.md`) hard-codes the agent roster.
- **Trust precedent.** A per-caller flag set only from the CLI already exists for outside sessions (`externals.trust_answers`, ADR 0146).

## Options considered

### 1. How a repo is loaded

- **A. Second `--agents` root per repo.** Smallest diff, but every call site that assumes one root multiplies, ids collide, and nothing marks origin. Rejected.
- **B. Plugins as a list of roots, with this repo as the built-in `core` plugin (chosen).** One loader path: the loader walks `[core, ...registered]`, each a `PluginRoot { id, prefix, definitionsDir, repoDir, serverRoot, allowsProlog, codeTrusted }`. The three dirs are named because they differ for a plugin:
  - `definitionsDir`: `<repo>/.agentbus` (core: the repo root). Agents, teams, workflows, shared skills and the plugin's own `agent.ts`/`events.json` are read from here.
  - `repoDir`: `<repo>` (core: the repo root). `workspace`/`workspaces`, the manifest's `workspaces` default and the default `workspace` resolve against it.
  - `serverRoot`: always this server's root, for every plugin. `data/` (worktrees, memory, `plugins.json`), the core `rules/` folder, `config/events.json` and `user/USER.md` stay here, as ADR 0099 puts data per server.

  Core keeps bare ids, `.pl` rules and `rule/4`; outside plugins get a prefix, no `.pl`, and `agent.ts`/`events.json` only while their pinned hash is trusted. Each `dirname(agentsDir)` site is mapped to exactly one of the three (list above, and the plan's E1a).
- **C. Copy or symlink outside agents into `agents/`.** Hides origin, mixes git histories, breaks removal. Rejected.

### 2. Id namespacing

| Form | Problem |
|---|---|
| `audio:mixer` | `:` already separates `agent:`, `team:`, `external:`, module names and rule names `<Id>:<N>`; parsing becomes ambiguous in Prolog and audits |
| `audio/mixer` | becomes nested folders in `data/memory/`, worktrees and URL paths |
| `audio--mixer` | fits today's regex, but unreadable and any core id with `--` collides |
| **`audio.mixer` (chosen)** | needs the id checks widened to one optional `<plugin>.` prefix; safe as a quoted atom, a folder name, a git ref and a URL segment |

Core agents keep bare ids, so nothing stored today changes (memory, audits, golden files, branches).

**Every id check, by kind** (lines at commit `1e48682`; each read in the code). Widen only the kinds marked *widen*; folder names and event names stay plain, because the loader adds the `<plugin>.` prefix after the folder name is checked.

| Kind | Where | Today | Change |
|---|---|---|---|
| Agent id (does it exist) | `adapters/definitions/definitions.ts:20` (`hasAgent`) | `[\w-]+` and a folder with `agent.md` | *widen*: `<plugin>.<name>` routes to the plugin's folder `<name>` |
| Agent id, workflow step `agent:` | `core/domain/workflows/workflow.ts:132` (uses `NAME`, line 18, `[a-z0-9-]+`) | agent id checked with the workflow-name regex | *widen*, with an agent regex of its own |
| Agent id, team lead and members | `core/domain/team.ts:94` (`PLAIN`, line 27) | `[a-z][a-z0-9_-]*` and in `agents/` | *widen*; a plugin team's short names resolve inside the plugin |
| Agent id, adaptive `planner:` | `core/domain/workflows/adaptive-settings.ts:128` (`ID`, line 17) | `[a-z0-9-]+` | *widen* (`sizes`, line 111, stays plain) |
| Agent id, event `to` | `core/domain/sources.ts:76` (`NAME`, line 25) | `[\w-]+` | *widen*, else a trusted plugin agent's `events.json` never loads, because its `to` is `audio.mixer` |
| Team id | `core/domain/team.ts:62` (folder name) | `PLAIN` | folder name stays plain; loader prefixes (`team:audio.dev`) |
| Workflow name | `core/domain/workflows/workflow.ts:177` (folder name, `NAME`) | `[a-z0-9-]+` | folder name stays plain; loader prefixes (`audio.change`) |
| Workflow reference, agent `workflows:` and team `workflows:` | `core/domain/agent-config/fields.ts:170` (`WORKFLOW_NAME`), `core/domain/team.ts:115` | `[a-z0-9-]+` | *widen*: a short name resolves to the plugin's own first, then core |
| Skill reference | `adapters/definitions/skills.ts:20` | `[a-z0-9-]+` after `shared:` | *widen* for `shared:<plugin>.<name>` (own plugin only); `shared:<name>` is always core; the folder and the `name:` of `SKILL.md` stay plain (`skills.ts:48`) |
| Event name | `core/domain/sources.ts:25` (`NAME`) used at lines 47 and 71 | `[\w-]+` | stays plain, so an event is `<agent id>.<name>` and the last dot always splits agent from name |
| Subagent file name | `adapters/definitions/subagents.ts:110` | `[\w-]+`, a *file* name | stays plain; not an agent id |
| Agent folder name | `agents.ts:48` (`basename`) | folder name | stays plain; the loader adds the prefix |

The same `[\w-]` pattern in `sources.ts:25` therefore must be split in two (an event-name pattern that stays plain and an agent-id pattern for line 76). Short names in frontmatter (`can_message`, `accepts_tasks_from`, team members, `delegate_only` lists, `workflows:`) resolve to the plugin's own agent first, then to core; a qualified name reaches another plugin. `can_message` and `accepts_tasks_from` are not regex-checked (`fields.ts:193-203`), only looked up. A plugin id is `[a-z0-9-]{1,32}`, and `core`, `agent`, `team`, `external`, `shared`, `plugin` are reserved. Registering a second plugin with an id already registered is refused; nothing inside two plugins can collide because their ids differ.

### 3. Manifest format

`plugin.yaml` vs `plugin.json` vs **`plugin.md` with frontmatter (chosen)**: agents and teams are already markdown with YAML frontmatter, parsed with the `yaml` package and the hand-written split of ADR 0011. The body is the plugin's description for humans and for `list_plugins`.

### 4. Where the registry lives

- SQLite table: consistent with `externals`, but the definitions adapters read files and have no store.
- **`data/plugins.json` (chosen)**: git-ignored with the rest of `data/`, per server like the database (ADR 0099), read on every load like the folders, written atomically by the CLI and by agentbus. Its mtime joins the rules signature, so a change re-consults the gate.

### 5. Watching

Not needed for correctness, because loaders do not cache. The server emits a `plugins_changed` live event when the registry is written so the page refreshes; edits inside a plugin show on the next fetch, as edits to `agents/` do today. An `fs.watch` on plugin folders is deferred until a real need.

### 6. Scaffolding: who writes the files

- Server writes into the outside repo from an agentbus call: the server would write outside its own data with no gate in between.
- **Agentbus returns the files, the session writes them (chosen)**; the CLI (run by the human) writes them directly. The calling Claude session already has its own permissions in that repo.

### 7. Rule assignment syntax

`rules:` lists in `plugin.md` (every agent of the plugin), `team.md` (the team's members) and `agent.md` (the agent). Each entry names a catalogue rule, with its parameters and an optional strength:

```yaml
rules:
  - no_delegation
  - edit_only: { name: own_area, paths: [/src/audio, /runs] }
  - delegate_only: { name: asks_core_only, agents: [scout, researcher] }
  - no_verify_skip: { strength: firm }
```

The loader turns each entry into a `uses/1` or `uses/2` clause and consults the generated text into the same module a `.pl` file would use (`agent:audio.mixer`, `team:audio.dev`). Plugin-wide rules go into every member agent's module; no new gate level and no change to `gate.pl`.

**How the clause text is built matters for "assignments only tighten".** The text is consulted (`engine.ts:93-123`), so a value pasted into it unquoted could close the term and append its own clause, for example `/a'])). rule(_, allow, default, x). x(['` would consult a loosening `rule/4`, and a `:- ...` value would run as a directive. Therefore the generator never pastes strings. Each entry is first validated against the catalogue (name known, only declared parameters, each value of its declared type: `name` an identifier, `agents` a list of agent ids, `paths` a list of `/`-paths, `strength` one of the allowed strengths), and a clause is then emitted from the *validated values* as a quoted Prolog term (SWI-Prolog's `~q`-style quoting of atoms and lists), never by concatenating the YAML text. A value that fails validation is a load error and no clause for that entry is generated, so only `uses/1,2` with catalogue-typed arguments can ever reach `consult`. With that, and because only `uses` is generated, assignments can only tighten; `restrict/3` and `rule/4` are never available to a plugin.

An unknown name or bad parameter is a load error reported by `validate_plugin`, and at decision time the same entry throws `unknown_library_rule`, which the gate already turns into `rules_error` for those members only. The catalogue is a data file (`rules/lib/catalogue.json`: name, parameters, decisions, allowed strengths, one line of meaning) checked by a test against the `lib_restrict/5` heads, and it is what the rule catalogue guide documents.

Frontmatter permissions that become facts (`can_message`, `accepts_tasks_from`, `workspaces`, `bash`, `web`, `capabilities`, `max_budget_usd`, `max_concurrent_tasks`, `subagents`) work the same in plugins, with these limits so a plugin cannot loosen what the human gave it:

- `workspace`/`workspaces` must lie inside the manifest's `workspaces`, which default to the plugin's repo (`repoDir`) and can be widened only by the human (`pnpm cli plugins add --workspace`).
- `manages_tasks`, `handles_feedback` and `claude_memory` are core-only; in a plugin they are a load error for that agent.
- `capabilities: [devserver]` runs a command the agent file names. The agent file is markdown and is not pinned by the trust hash, so letting it run would execute unpinned text: for now it is a load error in an outside plugin (open question 1). `browser` is allowed.

### 8. Trust for code

An outside `agent.ts` runs inside the server process with its full rights, and `events.json` starts turns with no human. Trust is therefore tied to exactly that code (decided, item 1):

- **What is hashed.** SHA-256 over the sorted list of relative path and content of every `.agentbus/**/agent.ts`, every file under `.agentbus/` that those files reach by a static relative `import` (followed transitively; normally `.agentbus/shared/**`), and every `.agentbus/**/events.json`. Nothing else in the repo.
- **Off by default.** Until `pnpm cli plugins trust <id>` (CLI only, like `trust-answers`; no agentbus tool can set it) records the hash in the registry, an agent with `runner: code` fails to load and the plugin's `events.json` files are ignored; the plugin's other agents, teams, workflows and skills work. `plugins trust` prints the files and the hash it pins before writing.
- **Hash changes.** The state becomes `stale`: the code is off as when untrusted, everything else keeps working, `list_plugins` and the page say so, and `plugins trust <id>` pins the new hash. Edits to markdown, to rules lists, or to anything outside the hashed files change nothing.
- **No unpinned code.** An `agent.ts` (or a file it imports) that imports a relative path leaving `.agentbus/`, uses a non-literal or dynamic `import()`, or a bare package specifier is a load error (the last depends on open question 2). So the hashed files are exactly the code that can run.

## Interaction defaults

- **Tasks and messages**: same rules as core. `'*'` in `accepts_tasks_from` covers other plugins' agents (decided, item 3). A plugin agent can hand a task to a core agent that accepts it (the `researcher` is useful), and a core agent can hand one to a plugin agent only if that agent lists it (or `'*'`).
- **Teams**: a plugin team's lead and members are all in that plugin; a core team cannot list plugin agents. Removing one plugin can never break another's team.
- **Skills** (decided, item 4): an agent's own skills (`agents/<name>/skills/`) are per agent and cannot clash. Shared skills are namespaced: a plugin's are `<plugin>.<name>` and are referenced `shared:<plugin>.<name>` by that plugin's agents only; `shared:<name>` always means the core skill. A plugin can never shadow or replace a core skill, and core agents resolve only against core skills.
- **Delegation guards, budgets, `reachable/2`**: unchanged, they key on ids.
- **Memory** (ADR 0125): `data/memory/audio.mixer/`, role and project topics as for any agent; the project scope of a turn is its task workspace, by default the plugin's repo. Removing a plugin keeps its notes; adding it again finds them.
- **Feedback** (ADR 0126): records store the qualified id; the core `feedback` agent triages and `amend_memory` targets `audio.mixer`. A plugin agent cannot be `handles_feedback`.
- **USER.md and souls**: every plugin agent reads this server's `user/USER.md` (the server root); its own `SOUL.md` is in its folder.
- **Registering from an outside session** needs no confirmation on the page (decided, item 2). `register_plugin` and `plugins add` share one use case that refuses a path that is not a git repo or lies outside the human's home folder, and registers untrusted, with workspaces limited to the repo.
- **One plugin per repo** (decided, item 5).

## Removing a plugin with work in flight

`unregister` refuses while any of the plugin's agents has an open task, listing them; `--force` cancels them (the cascade of ADR 0090) with reason `plugin removed`. Messages still queued to a removed agent fail as unclaimed through the watchdog (ADR 0117). `disable` keeps the entry and its notes and makes the agents unknown until enabled again.

## Open questions

1. **`devserver` in an outside plugin.** The command lives in markdown that the trust hash does not cover. Default until decided: a load error. Options: keep it off for plugins; or extend the hash to the `devserver` commands of `agent.md` (a change to the human's decision 1, hence asked).
2. **Bare package imports in an outside `agent.ts`.** `node:*` built-ins are not plugin code and are allowed. Packages from the plugin's `node_modules` would sit outside `.agentbus/` and so outside the hash. Default until decided: a load error; the alternative is to allow only packages this server already depends on.

Event-name splitting is not open: event names stay plain, so `<agent id>.<name>` splits on the last dot.

## Not chosen now

- A plugin level in the gate (`plugin:<id>` between core and team): compiled into agent modules instead.
- Plugins contributing features, capabilities, runners or MCP servers.
- Fetching plugins from a URL or registry: local paths only.
- Several plugins in one repo.
