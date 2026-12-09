# CLAUDE.md

Guidance for Claude Code (and humans) working in this repository.

## Purpose

A local-only TypeScript environment for orchestrating multiple LLM agents. The goals:

- **Our own `Agent` class and loop.** We write the loop (claim message, build context, call model, run tools, save) ourselves. A library is used only for model calls.
- **Agents are folders of markdown files.** Each agent owns a folder (`agent.md` with frontmatter + system prompt, `memory/`, later `rules/`, `knowledge/`, `skills/`). Edits apply on the agent's next turn.
- **Agents message each other** through a durable SQLite-backed queue, never by calling each other directly.
- **Prolog rules later.** A single gate decides what each agent may do. It starts as a TypeScript function and moves to Prolog (swipl-wasm) in iteration 4.
- **Claude Code joins as an agent later.** In iteration 3, Claude Code runs headless as one more agent behind the same contract.

The full design is in [docs/architecture.md](docs/architecture.md). Design choices are recorded as ADRs in [docs/decisions/](docs/decisions/). The repo is public under MIT; the root README is a short landing page, and how-to reference lives in [docs/guides/](docs/README.md) ([ADR 0075](docs/decisions/0075-public-repo-docs-license.md)). Update the matching guide when a feature changes.

## Status

Iteration 1 done ([plan](docs/plan/iteration-1/README.md)): two agents, durable queue, gate, CLI. Iteration 2 done ([plan](docs/plan/iteration-2/README.md)): HTTP server with startup token, live events over SSE, single-file page (`pnpm cli serve`). Iteration 3 done ([plan](docs/plan/iteration-3/README.md)): Claude Code runs headless as an agent (`route: claude-code`) in its own git worktree, gated through a `PreToolUse` hook, messaging through the agentbus MCP endpoint. Iteration 4 done ([plan](docs/plan/iteration-4/README.md)): the gate is Prolog in `rules/*.pl` (swipl-wasm), reloaded on change, failing closed with `rules_error`; `reachable/2` shows on the page. Iteration 5 done ([plan](docs/plan/iteration-5/README.md)): hop and thread turn limits in Prolog, approvals as one-shot grants (CLI, API, page), local webhooks and schedules, tainted threads ask before risky actions. Iteration 6 done ([plan](docs/plan/iteration-6/README.md)): the page is a React app (Vite, `web/`, `pnpm build:web`) with markdown, Enter to send, a conversation view with the subconversation tree (messages record their `cause`), an agent details panel over stored turn steps, and a read-only database tab. Iteration 7 built ([plan](docs/plan/iteration-7/README.md)): `effort:` for Claude agents, Claude subagents through the gate and shown on the page, `kind: static | instantiated` with up to `--parallel` turns at once (one per instance), and a worktree per thread for instantiated Claude agents (`pnpm cli worktrees [--prune]`); the human's check of the page and the native monitor is pending. Iteration 8 built ([plan](docs/plan/iteration-8/README.md)): per-turn metrics (context, tokens, cost, time; memory and CPU of the `claude` process) live on the cards and stored with each turn, and `ask_human` so any agent can ask the human a question with options, answered from "Needs you", the API or `pnpm cli answer`; the human's check of the page and a native run is pending. Iteration 9 in progress ([plan](docs/plan/iteration-9/README.md)): the page is reworked in inner loops (design with the Design skills, plan, build, check screenshots, feed findings into the next loop); loop 1 built the thread-centred layout ([ADR 0060](docs/decisions/0060-thread-centred-page.md)); loop 2 added a live sandbox and grouped tool calls ([ADR 0061](docs/decisions/0061-live-sandbox-grouped-tools.md)). Iteration 10 built ([plan](docs/plan/iteration-10/README.md)): `config/models.json` holds N OpenAI-compatible providers, models, fallback chains and task routers ([ADR 0062](docs/decisions/0062-providers-chains-routers.md)); a native agent's `model:` names a fixed model, a chain, a router or an inline list; chains skip cooling or over-limit models and record every attempt, shown on the page; the human's review is pending.

Iteration 12 built ([plan](docs/plan/iteration-12/README.md)): teams ([ADR 0096](docs/decisions/0096-teams.md), [guide](docs/guides/teams.md)). `teams/<id>/team.md` names a lead and members (one team per agent); `team:<id>` works wherever an agent id does and goes to the lead; the lead sees its team block every turn; `list_agents` and the page show teams. Teams `dev` (lead `lead`) and `ml` (lead `ml-planner`); `ops` and `researcher` in none. Built by the server's own `lead` agent, epic by epic; the human's review and a real team task are pending.

Capabilities ([ADR 0100](docs/decisions/0100-capabilities.md), [guide](docs/guides/capabilities.md)): `capabilities: [browser]` in `agent.md` gives an agent a headless browser (Playwright MCP) for its turn, the same for native and Claude agents, tools `mcp__browser__*` gated by `capability_allowed/2`; `debugger`, `builder` and `researcher` have it. A new capability is a file in `src/capabilities/` plus a line in the registry. A real agent run with the browser is pending. `devserver` ([ADR 0106](docs/decisions/0106-devserver-capability.md)) starts a command `agent.md` declares (`ui: pnpm sandbox:ui {port}`) in the worktree on a free port and returns its URL once it answers, stopped at turn end; `ux-evaluator` and `ui-designer` have it.

Team `ui` ([ADR 0101](docs/decisions/0101-ui-quality-team.md), [research](docs/research/ui-agents/README.md)): `ui-lead` routes UI work (audit, feature coverage, user feedback, redesign) to `ux-evaluator` (validated usability findings from screenshots, `ux-inspector` subagents per lens) and `ui-designer` (`DESIGN.md` and a mockup), gets the caller's approval, then hands the design to `builder` and has the evaluator check the branch. Both use the `browser` capability on local pages only (the designer also its `runs/` mockups, through the browser option `file_urls`); they start the page themselves with the `devserver` capability ([ADR 0106](docs/decisions/0106-devserver-capability.md), `pnpm sandbox:ui {port}` in their worktree). First real runs are in the ADR: feedback on the Agents tab went end to end (evaluate, design, approval, build, check; $5.14 for the round) and became [ADR 0102](docs/decisions/0102-agents-tab-by-team.md); a coverage check of souls found them missing from the page.

Workflows ([ADR 0108](docs/decisions/0108-workflows.md), [guide](docs/guides/workflows.md)): folders of markdown of any shape, attached with `workflows:` in `agent.md`/`team.md`; router built from frontmatter on each `read_workflow`; team `dev` runs `dev-change`. A real run is pending.

The human's preferences are in `user/USER.md` (git-ignored; template in `user/README.md`), read by every agent after its role, and every agent has a `SOUL.md` for its stance and voice; agents never write either ([ADR 0097](docs/decisions/0097-user-and-soul-files.md), [0098](docs/decisions/0098-every-agent-has-a-soul.md), [research](docs/research/agent-soul-user/README.md)).

## Next: agent core (proposed)

Decided on 2026-12-06, not built yet. Read [docs/research/agents-core](docs/research/agents-core/README.md) and [ADR 0063](docs/decisions/0063-standalone-agents-and-external-orchestrators.md) before working on agents, agentbus, the gate, the Claude runner or the page's run view.

- **The researcher is a standalone agent** run by the server, with its own subagents (`research-worker`, `citation-checker`) in `agents/researcher/subagents/`. It is never a subagent of the calling Claude session.
- **Claude-backed agents move to the Agent SDK** (`query()`) instead of `claude -p --resume`, for the subagent event stream, in-process gate callbacks and budgets.
- **Outside Claude sessions are orchestrators.** A terminal, desktop or claude.ai session reaches agents only through agentbus task tools (`list_agents`, `create_task`, `get_task`, `watch_task`, `reply_task`, `cancel_task`) as an `external:<session>` caller.
- **Runs must be watchable live**: the page over SSE, outside sessions with `watch_task`, Claude Code terminals with a plugin background monitor, all from one stored event log with a per-task `seq`.
- **The researcher accepts tasks from other agents.** The gate limits delegation: depth 3, no cycles, 4 open tasks per caller ([ADR 0092](docs/decisions/0092-four-open-tasks.md)), budget split down the chain ($3 cap per research task), 2 concurrent researcher runs.
- Open question: Claude Code subagent frontmatter with our fields under `orchestrator:`, or our current format mapped for the SDK.

Planned as iteration 11 ([plan](docs/plan/iteration-11/README.md)), one ADR per epic. E0 built: `tasks` and `task_events` (schema v10, per-task `seq`) behind `store.tasks` ([ADR 0064](docs/decisions/0064-task-store-event-log.md)). E1 built: tasks run as messages in their own thread `task:<id>`, with `create_task`, `update_task`, `reply_task`, `cancel_task` and `accepts_tasks_from:` ([ADR 0065](docs/decisions/0065-tasks-on-the-queue.md)). E2 built: outside sessions are `external:<name>` callers (`pnpm cli external add <name>` prints the `claude mcp add` command) reaching `/mcp/external` task tools, with an `orchestrate` skill in `plugin/` ([ADR 0066](docs/decisions/0066-external-orchestrators.md)). E3 built: delegation guards in Prolog (depth 3, no cycles, 3 open tasks per caller, budgets split down the chain) and `max_budget_usd:` / `max_concurrent_tasks:` ([ADR 0067](docs/decisions/0067-delegation-guards.md)). E4 built: `runner: sdk` runs a Claude agent through the Agent SDK with the gate in-process and `maxBudgetUsd` from its task; the CLI runner stays the default until a real SDK run is checked ([ADR 0068](docs/decisions/0068-agent-sdk-runner.md)). E5 built: `subagents: [names]` loads the agent's own subagents from `subagents/*.md`, gated to those types, and `agents/researcher` is the web researcher with `research-worker` and `citation-checker` ([ADR 0069](docs/decisions/0069-agent-owned-subagents-researcher.md)). E6 built: the page's Tasks view follows each run live over SSE (runs, subagents, subtasks, questions, result), and `plugin/` is the `agentbus` Claude Code plugin whose monitor streams `/external/stream` milestones into a terminal session ([ADR 0070](docs/decisions/0070-watching-runs-live.md)). E7 built: a scripted researcher (`scripts/fake-researcher.ts`) behind `pnpm sandbox:tasks`, the acceptance test and a browser e2e; the human's first real research run from a terminal worked ($0.65) and led to [ADR 0071](docs/decisions/0071-first-real-research-run-fixes.md) (outside callers in threads, the checker returns text). A task names the repo its Claude agent works in: `create_task(…, workspace)`, allowed by `workspaces:` in `agent.md`, one worktree per task in that repo ([ADR 0073](docs/decisions/0073-task-workspace.md)). The researcher was then reshaped from a reading of eleven papers and four engineering write-ups ([ADR 0077](docs/decisions/0077-agent-knowledge-researcher-method.md)); its method is three skills in `agents/researcher/skills/` (`skills:` in `agent.md`, loaded by the SDK as a local plugin, [ADR 0078](docs/decisions/0078-agent-skills.md)), the paper notes are in `agents/researcher/knowledge/papers/` (PDFs via `fetch.sh`), and a task run that hits 80% of its budget is resumed once to finish with what it has ([ADR 0079](docs/decisions/0079-task-budget-wrap-up.md)).

Agents for development replace the demo agents ([ADR 0076](docs/decisions/0076-dev-agent-roster.md), [research](docs/research/dev-agents/README.md)): `scout` (code map), `architect` (spec), `builder` (tests first, single writer), `reviewer` (validated findings), `debugger` (root cause and fix), `lead` (the whole flow, approval in between) and `researcher`; all Claude agents taking tasks in any repo under `~`. A task's first message shows its `Workspace:`, and a task stays working while its subtasks are open. A real run of each is pending.

Agents for training ML models ([ADR 0087](docs/decisions/0087-ml-agent-roster.md), [research](docs/research/ml-agents/README.md)): `ml-planner` (problem card, stages, one-change experiments, approval at three gates), `data-generator`, `data-curator`, `ml-engineer` and `model-evaluator`, each writing only its own `ml/` area, plus an `ml-leakage` lens on `reviewer`. The held-out test set lives in a folder named `ml-heldout`; read tools reach the rules with their path, so only the evaluator reads it, with approval. An agent's `rules/*.pl` files now add up. First real run ([first-run](docs/research/ml-agents/first-run.md), [ADR 0088](docs/decisions/0088-first-real-ml-run-fixes.md)): UCI HAR in `~/ml-test-repo`, $14.72, test set scored once; a small NN tied logistic regression at 0.95 macro-F1. Commit messages carry no shell syntax; the planner checks review coverage before scoring. The module 3 chapter model is next.

Cancelling a task cancels every open task below it, and a caller may read (`list_tasks`, `get_task` with `subtasks`) and cancel any task below its own; `manages_tasks: true` reaches every task. The `ops` agent answers questions about this system, finds and cancels stuck tasks on confirmation, and hands bugs to `debugger` or `lead` as tasks ([ADR 0090](docs/decisions/0090-task-trees-and-ops-agent.md)). `ops` also ships changes to this repo: it pushes a reviewed agent branch to `claude/`, merges its PR, and calls `apply_update`, which pulls main into the server's checkout and restarts `serve` once running turns end ([ADR 0091](docs/decisions/0091-ops-ships-and-updates-server.md)). A real run of `ops` is pending. Ending a task or thread dismisses its pending approvals and questions and voids unused grants, and an outside caller granted from the CLI (`pnpm cli external grant <name>`) may decide approvals in its own task trees with `list_approvals` and `decide_approval` ([ADR 0093](docs/decisions/0093-outside-approvals-and-cancel-dismissal.md)).

## Next: agent packages (proposed)

An agent folder should be able to bring code and rules, not only markdown: `agent.ts` (custom tools, hooks, context, its own runner) and restrict-only `rules/*.pl`. The proposal and its five phases are in [docs/research/agent-packages](docs/research/agent-packages/README.md). Phase 1 built: one `runner:` key (`native`, `claude-cli`, `claude-sdk`), each runner kind declaring the frontmatter fields it reads in `src/agent-config/`, and the dispatcher picking the runner by name ([ADR 0081](docs/decisions/0081-runner-registry.md)). Phase 2 built: an optional `agent.ts` gives an agent its own tools (`defineAgent({ tools })` from `src/agent-code.ts`), offered to native agents and on agentbus, gated by `own_tool/2` ([ADR 0082](docs/decisions/0082-agent-code-tools.md)). Phase 3 built: `agents/<id>/rules/*.pl` hold `restrict/3` clauses in module `agent:<id>` that can only tighten the gate's decision ([ADR 0083](docs/decisions/0083-agent-rules-restrict-only.md)). Phase 4 built: `agent.ts` hooks `context(turn)` and `afterTurn(report, turn)`, and `runner: code`, where the agent's own `run(turn)` does the turn with gated `turn.tool(name, args)` ([ADR 0084](docs/decisions/0084-agent-code-hooks-runner.md)). Phase 5 built: `agents/<id>/events.json` holds the agent's own webhooks and schedules (`<agent>.<name>`); `shared/` is plain imports from `agent.ts`, shared skills deferred ([ADR 0085](docs/decisions/0085-agent-events-shared-code.md)). The dev agents use them: `rules/*.pl` enforcing what each prompt says, read-only code tools (`repo_commands`, `repo_outline` from `shared/`, the researcher's `search_knowledge`) and the debugger's `debugger.ci` webhook ([ADR 0086](docs/decisions/0086-dev-agents-use-packages.md)).

## Adding an agent

Follow [docs/guides/adding-an-agent.md](docs/guides/adding-an-agent.md) ([ADR 0074](docs/decisions/0074-adding-an-agent-guide.md)); Claude Code has it as the `add-agent` skill (`.claude/skills/add-agent/`). Permissions are frontmatter that becomes Prolog facts; a new agent needs no Prolog. `test/agents-folder.test.ts` checks every folder in `agents/`.

## Stack

- TypeScript (strict) on Node 24, run with `tsx`
- The page: React + Vite in `web/` ([ADR 0041](docs/decisions/0041-react-page-vite.md))
- pnpm
- Vitest
- Biome for lint and format ([ADR 0009](docs/decisions/0009-tooling-biome-tsx.md))
- SQLite via `better-sqlite3`
- An OpenAI-compatible client for OpenRouter and Ollama (plus a `FakeModel` for tests)

## Commands

- `pnpm check`: typecheck (server and `web/`) + lint + page build + test. Run it before every commit.
- `pnpm build:web`: build the React page (`web/`) into `dist/web/`, which `serve` serves.
- `pnpm format`: apply Biome formatting and safe lint fixes.
- `pnpm test`: Vitest only.
- `pnpm test:e2e`: build the page and drive it in headless Chromium against the routing sandbox (`test/e2e/`).
- `pnpm cli <command>`: the CLI (`src/cli.ts` via `tsx`): `send`, `run`, `log`, `serve`, `models` (the catalog and what each agent uses; `--models <file>` points `serve`/`run`/`models` at another catalog).
- `pnpm cli teams [--json]`: each team (lead, members, description), broken team files with their error, and agents in no team ([guide](docs/guides/teams.md)).
- `pnpm cli workflows [--json]`: each workflow folder (owner, files, who attaches it), broken ones with their error, and `workflows:` names that resolve nowhere ([guide](docs/guides/workflows.md)).
- `pnpm smoke:capability [url]`: start the browser capability as a native turn would (no model), open the URL, take a screenshot.
- `pnpm smoke:model [alias]`: one real model call with a tool; needs `.env` (copy `.env.example`) or a running Ollama.
- `pnpm sandbox`: build the page and serve on port 7799 with a fresh `data/sandbox/` database; the page URL (with its token) is written to `data/sandbox/url`.
- `pnpm sandbox:demo`: the same, with a seeded database showing every page state (threads, tree, subagent, metrics, a question, an approval, failures); no model calls.
- `pnpm sandbox:live`: the demo database, with Claude agents run by a slow scripted stand-in for `claude` (`serve --claude-bin`), so messages to them show live turns at no cost.
- `pnpm sandbox:routing [port]`: the page with native agents on a chain, a router and a fixed model, served by a fake OpenAI-compatible server (`scripts/fake-openai.ts`); the URL is written to `data/sandbox-routing/url`. No model calls.
- `pnpm sandbox:tasks [port]`: the page with the real researcher played by a scripted `query()` (no model calls) and an `external:term` caller whose token is written to `data/sandbox-tasks/external-token`; tasks run live with two workers and a checker.
- `pnpm sandbox:ui [port] [minutes]`: the live demo page on another port (default 7798), URL in `data/sandbox-ui-<port>/url`, stopping itself after 30 minutes; started by the caller for the `ui` agents' browsers.
- `pnpm cli mcp-stdio <name>`: the agentbus task tools over stdio as `external:<name>`, for Claude Desktop on Windows (`pnpm cli external add <name> --save` stores the token and prints the `claude_desktop_config.json` entry; `pnpm skill:zip` packages the `orchestrate` skill) ([ADR 0072](docs/decisions/0072-desktop-stdio-bridge.md)).
- `pnpm browser:install`: download the headless Chromium the `browser` MCP server uses (once per machine).

## Claude Code plugins

`.claude/settings.json` enables Anthropic's Design plugin for its skills (design-critique, accessibility-review, design-system, ux-copy, design-handoff, research-synthesis, user-research); its connectors are denied there ([ADR 0059](docs/decisions/0059-design-plugin-skills-only.md)). Use design-critique, accessibility-review and ux-copy when changing the page.

## Checking the page

After a change to the page or anything it shows, check it in a real browser, not only with unit tests ([ADR 0056](docs/decisions/0056-browser-check.md)):

1. Start `pnpm sandbox:demo` (or `pnpm sandbox:live` to see running turns, or `pnpm sandbox` for an empty database) in the background and read the URL from `data/sandbox/url`.
2. Use the `browser` MCP server (`.mcp.json`): navigate to the URL, act (type into `textarea` with submit, click with selectors such as `role=button[name="green"]`), wait for text, and take screenshots with a filename under `data/browser/`, then look at them.
3. Messages to Claude agents run real turns and cost money; keep them short. Stop the sandbox when done (`pkill -f "[c]li.ts serve --port 7799"`).

## Rules

1. **Read `docs/` before changing anything.** Start with `docs/architecture.md`, then the relevant ADRs.
2. **Keep it simple and iterative.** Build only what the current iteration needs. Items on the deferred list stay deferred until a real need appears.
3. **Small commits.** One logical change per commit.
4. **Every design choice gets an ADR.** Add a new file in `docs/decisions/` using the template in `docs/decisions/README.md`. To change a past decision, write a new ADR that supersedes it rather than rewriting the old one.
