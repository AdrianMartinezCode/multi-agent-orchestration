# Project plugins

How to give another repo its own agents, teams, workflows and skills, and have this server load them without a restart. For people who write a plugin, and for Claude Code sessions that write one for a user. Why it is built this way: [ADR 0154](../decisions/0154-project-plugins.md) and [ADR 0155](../decisions/0155-plugin-skill-names.md); the plan is in [plan/project-plugins](../plan/project-plugins/README.md).

A **plugin** is a folder `.agentbus/` at the root of a git repo. This repo is the built-in plugin `core`; every other plugin is a repo registered on this server. One plugin per repo. Plugin agents look and behave like the ones in `agentbus/agents/`: same tasks, same gate, same page. The differences are the id prefix, a few limits (below), and that a plugin carries no Prolog.

## Quick start

From a Claude Code session on the server's `agentbus` MCP (the [`orchestrate` skill](../../plugin/skills/orchestrate/SKILL.md) tells the session to do this when the user asks for agents for a project):

1. `plugin_format`: read what is allowed.
2. `scaffold_plugin(repo, id, agents?)`: get the starting files. **The tool writes nothing.**
3. The session writes the files into `<repo>/.agentbus/` and edits them to fit the project.
4. `validate_plugin(repo)`: fix every error it lists, then call it again.
5. `register_plugin(repo)`: the agents appear in `list_agents` as `<id>.<name>`.
6. If the plugin has code (`agent.ts` or `events.json`), the human runs `pnpm cli plugins trust <id>` once in a terminal.

From a terminal the same flow is `pnpm cli plugins scaffold <repo> --id <id> [<agent>...]` (this one writes the files, and refuses to overwrite), `plugins validate <repo>`, `plugins add <repo>`. The starting files are the template in `agentbus/templates/plugin/.agentbus/`; it is itself a valid plugin (a test checks it).

## Layout

```
<repo>/.agentbus/
  plugin.md                    # the manifest (required)
  agents/<name>/agent.md       # frontmatter = config, body = prompt
  agents/<name>/SOUL.md        # stance and voice (every agent has one)
  agents/<name>/skills/, subagents/, knowledge/    # optional; no rules/*.pl
  teams/<name>/team.md         # a lead and members, all from this plugin
  workflows/<name>.json        # a workflow shape
  workflows/<name>/            # the older form: a folder of markdown
  shared/skills/<name>/SKILL.md  # a skill shared by the plugin's agents
  shared/...                   # code an agent.ts imports (pinned by trust)
```

The agent, team, workflow and skill formats are the ones of the rest of this project: [Adding an agent](adding-an-agent.md) for `agent.md` and `SOUL.md`, [Teams](teams.md), [Workflows](workflows.md). `plugin_format` (or `pnpm cli plugins format`) prints the layout and everything below, always matching the loader.

## Workflows

**`workflows/<name>.json`** is a shape exactly as the `workflow` tool's `define` takes it: `name` (equal to `<name>`), `title`, `description`, `when_to_use`, `not_for`, `start`, `nodes`, `edges`, and what else a graph has. `scaffold_plugin` writes one. A node's `agent` or a nested `shape` may be written by its short name in the plugin; another plugin's may not be named. `$owner` is whoever runs the shape.

**`workflows/<name>/`** is the older form, a folder of markdown with a `WORKFLOW.md`. It is turned into a shape; do not write a new one.

- The frontmatter of `WORKFLOW.md` has `name` (the folder's), `description` (one line) and `kind` (`sequence`, the default, or `verification-loop`). Every other file has `name` and `description`, and may have `agent`, `gate: human`, `next` and `order`.

- A sequence becomes one step for whoever runs it (`$owner`) per file, by `order`, with the file's text as its instructions. A file with `agent:` gets a first line saying whom to hand it to, and `gate: human` adds a question to a person after the step. Other files and the body of `WORKFLOW.md` are documents of every step.
- A `verification-loop` becomes a loop of its maker and verifiers, at most `max_iterations` times. Then `on_exhausted` says what happens: ask a person, fail, or accept with the findings.
- There is no shape for an `adaptive` folder, one with sub-workflows, or one whose `next:` is not simply the file after it.

**In the store** a shape of plugin `audio` is `audio.<name>`, in the scope `plugin:audio`, so it never hides a default or another plugin's shape. The server brings them in when it starts and every 10 seconds: a new version when the content changes, archived when the workflow or the plugin is gone (or the plugin is disabled) and back with its versions when it returns. A file that stops reading or passing its checks leaves the stored version as it was. A person cannot archive one by hand, and nobody changes one: copy it under another name. Who may see and start it follows the rules of any shape: a node that names a plugin's agent starts only from a folder inside the plugin's repo, and an agent with special powers needs an approval.

`pnpm cli plugins` and `GET /api/plugins` show each workflow's shape, or why there is none. `validate_plugin` reports every problem of both forms with its place and stores nothing: each is an error of that workflow alone. The rest of the plugin still loads.

## The manifest: `plugin.md`

YAML frontmatter, then a description body.

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | 1 to 32 characters of `a-z`, `0-9` and `-`. Not `core`, `agent`, `team`, `external`, `shared` or `plugin`. Prefix of every id the plugin adds. |
| `name` | yes | A short title shown in lists. |
| `version` | yes | Your own, such as `0.1.0`. |
| `description` | no | What the plugin is for; the file's body when absent. |
| `contributes` | no | `{ agents?, teams?, workflows? }`: lists of folder names to load. Every folder found when absent. |
| `rules` | no | Rules from the [catalogue](rule-catalogue.md), applied to every agent of the plugin. They only tighten what an agent may do. |
| `workspaces` | no | Folders, relative to the repo, where its agents may work. The repo itself by default. Only the human widens it, from the CLI (`plugins add --workspace`). |

```markdown
---
id: audio
name: Audio project agents
version: 0.1.0
rules:
  - no_verify_skip: { strength: firm }
workspaces: [.]
---
Agents that work on the audio project: a mixer that changes DSP code and a reviewer.
```

## Ids

An entity of plugin `audio` is `audio.<name>`: agent `audio.mixer`, team `team:audio.dev`, workflow `audio.change`, skill `shared:audio.eq`. You write the plain folder name; the loader adds the prefix. Folder names stay plain (`[a-z0-9-]{1,32}`), and an event name is plain too: event `tick` of `audio.mixer` is `audio.mixer.tick`.

Inside a plugin a short name (in `can_message`, a team's `lead` and `members`, a workflow step's `agent:`) means the plugin's own agent first, then a core one. So `can_message: [reviewer]` in `audio.mixer` reaches `audio.reviewer`, and `[researcher]` reaches the core researcher. Nothing else changes: tasks, messages, delegation limits and the gate key on the full id.

Skills are namespaced. List a core skill as `shared:<name>` and the plugin's own as `shared:<plugin>.<name>`; a plugin never overrides a core skill, and may not use another plugin's. Claude sees a plugin skill under a name of its own (`shared.<plugin>:<name>`), so two plugins with an `eq` skill do not collide ([ADR 0155](../decisions/0155-plugin-skill-names.md)).

Memory, feedback and branches use the full id: notes of `audio.mixer` are in this server's `data/memory/audio.mixer/`, its task branches are `agent/audio.mixer@<thread>`, and its worktrees are under this server's `data/worktrees`, not in the plugin's repo.

## Rules (`rules:`)

A plugin carries no Prolog: any `.pl` file under `.agentbus/` is a load error. To restrict its agents it lists entries from the rule catalogue in `rules:`: [Rule catalogue](rule-catalogue.md) says which rules exist, their parameters and strengths, and `plugin_format` prints the same list. Entries only tighten what the gate allows. `pnpm cli gate explain <plugin>.<agent> '<term>'` loads the registered plugins and shows which entry decided, by file and line. A rule or parameter the catalogue does not know, a value of the wrong type, or `strength: invariant` on a rule that can ask, is a load error for the plugin (see below).

## Limits on a plugin's agents

- `workspace` and `workspaces` must lie inside the manifest's `workspaces` (the repo by default). The default `workspace` is the repo.
- `manages_tasks`, `handles_feedback`, `claude_memory`, `manages_plugins`, `judges_evals`, `runs_evals` and `labels_evals` are for core agents only. `manages_plugins: true` gives a core agent the plugin tools (`plugin_format`, `scaffold_plugin`, `validate_plugin`, `list_plugins`, `register_plugin`, which asks the human and takes only the task's workspace, and `land_plugin(branch)`, which asks the human and fast-forwards the task's checkout to the caller's task branch commit only if the diff is plain files below `.agentbus/`, with no code, `.pl` file, link or submodule); there is no tool to unregister or to trust (ADR 0160).
- `capabilities: [devserver]` is not allowed (its command is markdown outside the trust hash).
- `runner: code` needs trusted code.
- A team's lead and members are all from the same plugin.

## Who can reach a plugin's agents

An agent hands a plugin's agent a task, or sends it a message, only in two cases (ADR 0164): it belongs to the same plugin, or it works in a task whose workspace is inside the plugin's repo. This covers core agents and the agents of other plugins, and it is checked before `accepts_tasks_from`, so `'*'` there does not open a plugin's agents to every agent, and no rule can loosen it.

- The workspace that counts is the one of the caller's current task: the repo it was created with, else the agent's default workspace. The `workspace` argument of `create_task` does not grant reach: it only says where the new task works. A turn outside any task reaches no plugin agent.
- `human` and `external:*` callers are not limited by workspace; `accepts_tasks_from` still applies to them.
- A team lead with `delegate_team_or` may also hand a task to a plugin agent its task can reach.
- To use a plugin's agents, create the task in its repo: for example, give the plugin's `workspace` when you ask the dev team for a change there.
- What a core agent sees follows the same rule. When its task works inside a plugin's repo, its context has a `## This workspace's plugin: <id>` section listing that plugin's agents and what each does; a team lead is also told it may hand a step to one of them. Elsewhere it sees no plugin agent. `list_agents` takes an optional `workspace` that leaves out the agents, and their teams, of plugins whose repo does not contain it.

## Trust

Most of a plugin is markdown, which reloads by itself and needs no trust. Trust only covers the **runnable code**: every `agent.ts` under `.agentbus/`, the files under `.agentbus/` that they import (normally `.agentbus/shared/`), and every `events.json`. Nothing else in the repo is hashed, so changing other files never asks again.

- A repo is registered **untrusted**. Until the human runs `pnpm cli plugins trust <id>`, an agent with `runner: code` does not load and `events.json` is ignored; the rest of the plugin works.
- `plugins trust <id>` prints the files it pins and their hash, and stores the hash. Editing any pinned file makes the plugin `stale`: that code is off again until `plugins trust <id>` runs again. `plugins untrust <id>` forgets the hash.
- `plugins` and `list_plugins` show `trust`: `none` (never trusted), `current` or `stale`.
- **Trust is human-only.** It is a CLI command; no agentbus tool and no HTTP route can set it (a test lists them). A session should tell the user to run it, not look for a way around.
- An `agent.ts` (or a file it imports) that imports anything outside `.agentbus/`, such as `../src/x.ts` or a bare package, or uses a computed or dynamic `import()`, is a load error even when trusted, so no unpinned code runs. `node:*` built-ins are allowed. A path through a symlink is an error too.

## What makes a plugin fail to load

Each error names the file and the field, and affects only the entity or plugin that has it; core and other plugins keep loading.

- A `.pl` file anywhere under `.agentbus/`.
- `manages_tasks`, `handles_feedback`, `claude_memory`, `manages_plugins`, `judges_evals`, `runs_evals` or `labels_evals` in a plugin agent.
- A `workspace` or `workspaces` entry outside the manifest's `workspaces`.
- A team lead or member from another plugin or from core.
- A skill reference to another plugin's shared skill.
- `capabilities: [devserver]`.
- `runner: code` or an `agent.ts` while the code is untrusted or stale (the agent is off; the rest works).
- An `agent.ts` import outside `.agentbus/`, a bare package, or a non-literal or dynamic `import()`.
- A `rules:` entry the catalogue does not allow. Every agent of the plugin is then denied everything (`rules_error`) until it is fixed.
- A reserved or duplicate plugin id.

`validate_plugin` shows these as a list of `{ file, field, problem }`.

It also returns `warnings`, a list of the same shape, that never block registering ([ADR 0165](../decisions/0165-onboarding-team.md)). A plugin agent whose bare name is a core agent's id, or a usual alias of one (`dev`, `developer`, `coder`, `implementer` for `builder`; `review`, `code-reviewer` for `reviewer`; `explorer`, `mapper` for `scout`; `tester`, `qa` for `verifier`; `spec`, `designer` for `architect`; `research` for `researcher`), gets an `overlaps_core` warning that reads "agent audio.dev could maybe do the same work as default agent builder". `plugins validate` prints it as `warning: ...`. Keep the agent only for domain value a core agent given the repo as its workspace cannot give: tools or permissions, knowledge, a repeated procedure.

## The six tools

On `/mcp/external` and the stdio bridge for an `external:<name>` session; each has a twin under `pnpm cli plugins`. None of them needs a confirmation on the page.

| Tool | CLI | Use it when |
| --- | --- | --- |
| `plugin_format` | `plugins format [--json]` | Before writing or editing a plugin by hand: layout, manifest fields, load errors, frontmatter limits and the rule catalogue. |
| `scaffold_plugin(repo, id, agents?)` | `plugins scaffold <repo> --id <id> [<agent>...]` | Starting agents for a repo that has none. The tool returns the files (absolute path and content, and which exist already) and writes nothing; the CLI writes them and refuses to overwrite. `agents` names the agents to create, the first leading the team. |
| `validate_plugin(repo or id)` | `plugins validate <repo\|id> [--json]` | After any edit, before registering, or when an agent of a plugin behaves unexpectedly. Errors by file and field, without registering. Exits 1 on errors. |
| `register_plugin(repo)` | `plugins add <repo> [--workspace <dir>]...` | Once a plugin validates. Adds it untrusted, with workspaces limited to the repo. Refuses a path that is not a git repo or lies outside the human's home folder (no override), a repo with no valid `plugin.md`, and a second plugin with the same id or the same repo. |
| `unregister_plugin(id, force?)` | `plugins remove <id> [--force]` | To remove a repo's agents. With open tasks it refuses and names them; `force` cancels them (and their subtasks) with `plugin removed`. The repo and the agents' memory notes stay. |
| `list_plugins()` | `plugins [--json]` | To see which repos are loaded: id, path, enabled, trust, agents and load errors. A moved or deleted repo shows as broken. |

The CLI has more for the human: `plugins enable <id>` and `plugins disable <id>` (stop loading a plugin without forgetting it), and `plugins trust <id>` and `plugins untrust <id>`. There is no `reload` tool: loaders read the files on every call, so an edit to markdown shows at once and `validate_plugin` shows the current state.

An outside session reads the tool list when its agentbus connection starts. After a server update that adds tools, renew the connection (reconnect the `agentbus` MCP server, or start a new session) to see them ([ADR 0157](../decisions/0157-plugin-first-run-fixes.md)).

## Asking the onboarding lead

Instead of writing a plugin by hand, give the core agent `onboarding-lead` a task ([ADR 0160](../decisions/0160-plugin-onboarder-agent.md), renamed and made a team lead by [ADR 0165](../decisions/0165-onboarding-team.md)): create a task for `onboarding-lead` (`create_task("onboarding-lead", …)` from a session) with the repo's absolute path as its workspace and a line on what the repo is for. It leads team `onboarding`: `onboard-researcher` profiles the repo (recurring tasks with evidence, the operations of its product from its docs and its MCP or API tools, and which core agent already covers each), `advocate` pushes back on the lead's draft roster (keep, drop or reuse a core agent) and names the operations no agent takes ([ADR 0170](../decisions/0170-onboarding-sees-product-operations.md)), and the core `scout`, `researcher` and `builder` serve it when a step needs them (the builder only for a plugin agent that needs an `agent.ts`). It proposes a very small roster and writes `.agentbus/` on its own branch. The proposal and the file review quote each overlap warning of `validate_plugin` with the advocate's reason for keeping that agent.

The lead follows the `onboard-repo` workflow ([ADR 0166](../decisions/0166-onboarding-workflow.md)): explore, research, advocate, propose, build, review, land, evaluate. The first question shows seven items, each to approve, modify or deny: the recurring tasks it found with evidence; the plugin agents it proposes and the tasks each takes; teams; workflows; core agents it reuses and for which tasks; what the advocate dropped, with one plain sentence for each overlap ("agent x could maybe do the same work as default agent y") and the reason to keep, drop or reuse; and whether to evaluate now or later, with the cost estimate. An overlap is a warning, never a block: you decide.

If you ran the old `plugin-onboarder`, move its notes to the new agent with one command, not done by code: `mv data/memory/plugin-onboarder data/memory/onboarding-lead`. It asks the human at three points ([ADR 0161](../decisions/0161-plugin-onboarder-first-run-fixes.md)): to confirm the scope, roster, evaluation now or later and estimate; to review the files it wrote; and at `land_plugin` (copying them into the repo's checkout), whose approval also registers the plugin. "Evaluate now" covers its evaluation tasks, so those ask nothing more. Its budget ceiling is 25 USD. It never trusts the plugin: if there is an `agent.ts` or `events.json`, the human runs `pnpm cli plugins trust <id>`.

## The Plugins tab

The page has a Plugins tab (`/plugins`, and `/plugins/<registered id>` for one plugin) after Agents ([ADR 0159](../decisions/0159-plugins-tab.md)). The list shows every registered plugin, those to fix first, with its state and what it loads; a plugin's page shows what is wrong, its facts (registered id, the manifest's id when it differs, version, repo, loading, trust, workspaces) and what it brings (agents, teams, workflows, shared skills, rules). Next to each fact that a command changes the page shows the command as text to copy; the tab has no button that registers, trusts, enables, disables or removes a plugin. The nav count reads `N to fix` when a plugin is broken, has errors or has code off. `GET /api/plugins` carries `teams`, `workflows`, `skills`, `rules` and `manifestId` for it.

![The Plugins tab: a loaded plugin with its facts, the commands that change them, and the agent and rules it brings](../images/plugins.png)

## Removing and moving

`unregister_plugin` drops the plugin; its agents disappear from `list_agents` on the next call. Removing is refused while an agent of the plugin has an open task, unless forced. If the repo is moved or deleted, `plugins` shows it as broken with its path and loads nothing; remove it and add it again from its new place. A plugin whose manifest `id` changed after registering shows an error until it is removed and added again.

## Checklist

- [ ] `plugin_format` read; `plugin.md` with `id`, `name`, `version`.
- [ ] Each agent has a one-line `description` (what it does, when to use it), a prompt with a stop condition, and a `SOUL.md`.
- [ ] Least privilege: `can_message`, `bash`, `workspace` only as needed.
- [ ] No `.pl`, no `devserver`, no core-only fields.
- [ ] `validate_plugin` shows no errors; then `register_plugin`.
- [ ] If there is `agent.ts` or `events.json`: the human has run `pnpm cli plugins trust <id>`.
