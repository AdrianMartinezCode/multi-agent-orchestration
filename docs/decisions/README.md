# Architecture Decision Records

One file per design decision, numbered in order: `NNNN-short-title.md`. Never rewrite an accepted ADR; write a new one that supersedes it and update the old one's status.

| ADR | Decision |
| --- | --- |
| [0001](0001-own-agent-loop.md) | Own agent loop, library only for model calls |
| [0002](0002-sqlite-durable-queue.md) | SQLite durable queue, single writer, behind a `Store` interface |
| [0003](0003-a2a-messages-mcp-tools.md) | A2A-shaped messages; MCP for tools and for Claude Code |
| [0004](0004-one-agent-contract.md) | One agent contract |
| [0005](0005-local-only.md) | Local only on 127.0.0.1, startup token in iteration 2 |
| [0006](0006-prolog-swipl-wasm.md) | Prolog via swipl-wasm, deferred to iteration 4 |
| [0007](0007-iterative-delivery.md) | Iterative delivery, starting with CLI-only iteration 1 |
| [0008](0008-claude-code-headless.md) | Claude Code headless per message with a `PreToolUse` gate hook |
| [0009](0009-tooling-biome-tsx.md) | Tooling: Biome for lint and format, tsx to run TypeScript |
| [0010](0010-store-audit-turns-ids.md) | Store: `audit` and `turns` tables, UUID ids with a sequence for order |
| [0011](0011-agent-frontmatter-parsing.md) | Agent frontmatter: `yaml` package, hand-written split and validation |
| [0012](0012-gate-async-rule-table.md) | Gate: async signature, ordered rule table named like Prolog predicates |
| [0013](0013-openai-client-tool-format.md) | Model calls: `openai` client, OpenAI tool format normalised into `TurnEvent` |
| [0014](0014-atomic-turn-commit.md) | Loop: atomic turn commit, idempotent replay, safety caps |
| [0015](0015-cli-and-log-format.md) | CLI: `parseArgs`, final answers in `turns`, plain log lines |
| [0016](0016-default-model-nemotron.md) | Default model `nvidia/nemotron-3-ultra-550b-a55b:free` (supersedes 0013's provisional pick) |
| [0017](0017-live-events.md) | Live events: in-process, not stored, announced after commit |
| [0018](0018-hono-server-token-cookie.md) | Server: Hono, token cookie plus Bearer, loop and server in one process |
| [0019](0019-single-file-page.md) | Web page: one HTML file, no build, strict CSP (superseded by 0041) |
| [0020](0020-routes-and-dispatcher.md) | `route` picks the runner; a Dispatcher in front of AgentRunners |
| [0021](0021-gate-hook-turn-tokens.md) | Claude Code reaches the gate through an HTTP PreToolUse hook, with per-turn tokens |
| [0022](0022-code-tool-rules.md) | Gate rules for Claude Code tools |
| [0023](0023-agentbus-mcp-endpoint.md) | agentbus is an HTTP MCP endpoint in the server; Claude's sends commit with the turn |
| [0024](0024-worktree-per-claude-agent.md) | One git worktree per Claude Code agent |
| [0025](0025-claude-session-per-thread.md) | One Claude Code session per agent and thread |
| [0026](0026-claude-system-prompt-flag.md) | Claude Code gets the agent's prompt with --append-system-prompt, not a generated CLAUDE.md |
| [0027](0027-claude-invocation-flags.md) | How the runner invokes Claude Code: flags, permissions, environment |
| [0028](0028-run-starts-server-stops-children.md) | `run` starts the server on a free port; shutdown stops `claude` children |
| [0029](0029-resumed-session-prompt-updates.md) | A resumed Claude session gets changed instructions in the message (supersedes part of 0026) |
| [0030](0030-web-opt-in.md) | `web: true` opts a Claude Code agent into WebSearch and WebFetch |
| [0031](0031-prolog-engine.md) | One swipl-wasm engine per process; values reach Prolog only as bindings; errors throw and the gate fails closed |
| [0032](0032-prolog-facts.md) | TypeScript normalises the gate input into facts and an action list; Prolog decides; facts for every agent per decision |
| [0033](0033-prolog-decide-clauses.md) | The gate as ordered `decide/4` clauses with cuts in `rules/gate.pl`, rule names unchanged; `reachable/2`; `createPrologGate` fails closed with `rules_error/0` |
| [0034](0034-rules-folder-reload-one-gate.md) | Rules in `rules/*.pl`, reloaded on change, read-only to agents; one Prolog gate, TypeScript rule table deleted (supersedes part of 0012) |
| [0035](0035-thread-limits-turn-check.md) | Hop and thread turn limits as Prolog rules over thread facts, limits in `rules/limits.pl`, the dispatcher gates each turn, `rules_error` pauses the queue (supersedes 0014's cap) |
| [0036](0036-lease-renewal-deferred.md) | Lease renewal deferred until a second worker exists (supersedes part of 0002) |
| [0037](0037-approvals-grants.md) | Approvals: an `ask` records a request and the turn ends; approving gives a one-shot grant (`approved/0`) and a wake-up message; the grant key is the action list (supersedes 0021's `ask` handling) |
| [0038](0038-outside-events.md) | Outside events: `source:<name>` messages from `config/events.json`; local webhooks (`POST /hooks/:name`, per-source secret); simple schedules; bodies framed as untrusted data |
| [0039](0039-tainted-threads.md) | Tainted threads (holding a `source:*` message) ask before Claude Bash, edits and sends to Claude agents; `decide/4` runs rule → taint → grant |
| [0040](0040-subconversations-and-agent-kinds.md) | Vocabulary: thread, subconversation (two agents, both directions, a graph rooted at the human), instance; agent kinds static and instantiated as the direction, mechanics decided when built |
| [0041](0041-react-page-vite.md) | The page is a React app (Vite) in `web/`, built into `dist/web` and served by the same server under a same-origin-only CSP; wire types imported from the server (supersedes 0019) |
| [0042](0042-markdown-rendering.md) | Markdown rendered as React elements (react-markdown, GFM, rehype-sanitize); raw HTML shown as text; unsafe links as text; images not loaded; Enter sends, Shift+Enter adds a line |
| [0043](0043-message-cause-thread-graph.md) | `messages.cause` (schema v6) set by `commitTurn` and approval wake-ups; the thread graph (nodes, subconversations with opener and parent, edges) derived on read; `GET /api/threads`, `/graph`, `/messages` |
| [0044](0044-conversation-view.md) | Conversation view: main chat for the human's conversation; a hand-drawn SVG tree of subconversations (column = depth, row = first appearance); selecting one shows it and the human picks the recipient to write into it |
| [0045](0045-turn-steps-agent-details.md) | Turn steps (model replies, tool calls with decisions) stored with each committed turn (schema v7); `GET /api/agents/:id` and a details panel show definition, rules, sessions, pending work and recent turns |
| [0046](0046-database-tab.md) | Database tab: read-only `GET /api/db` and `/api/db/:table` over an allow-list of tables, newest first with a rowid cursor, JSON columns parsed; queries in the store |
| [0047](0047-claude-effort.md) | `effort:` in `agent.md` (low … max), checked on load, passed as `claude --effort`; Claude agents only |
| [0048](0048-claude-subagents.md) | Claude subagents: `subagents: true` → `subagent_allowed/1` (asks in tainted threads); the hook covers a subagent's tool calls under the same token; subagent replies and calls are stored as steps with a `parent`; `--forward-subagent-text` |
| [0049](0049-instances-and-agent-kinds.md) | An instance is (agent, thread); `kind: static \| instantiated`; the claim skips busy instances (static: any claim; instantiated: a claim in the thread) |
| [0050](0050-parallel-turns.md) | Up to `--parallel` turns at once (default 4) in one process; leases still deferred; events carry `messageId`; cards count running turns |
| [0051](0051-worktree-per-instance.md) | Instantiated Claude agents work in `<agent>@<thread>` on `agent/<agent>@<thread>`; safe thread ids only; `pnpm cli worktrees [--prune]`; extends 0024 |
| [0052](0052-subagent-runs-panel.md) | A subagent node shows its runs (prompt, steps, report) in the right panel via `GET /api/threads/:id/subagents`; the page refetches the tree on `turn_finished` too |
| [0053](0053-turn-metrics.md) | Per-turn metrics (context, tokens, cost, time; RSS and CPU of the `claude` process by `ps` sampling) stored with the turn and sent live as `turn_metrics` |
| [0054](0054-cpu-time-from-proc.md) | CPU time of the `claude` process from `/proc/<pid>/stat` on Linux (`ps` has whole seconds); `ps` stays for memory and macOS |
| [0055](0055-questions-to-the-human.md) | Agents ask the human with `ask_human(question, options?, multiple?)` (native and agentbus), end the turn, and get the answer as a message in the thread; allowed for all by `ask_human_any/0`; not an approval |
| [0056](0056-browser-check.md) | Claude checks the page in headless Chromium through the Playwright MCP server (`.mcp.json`, local origins only) against `pnpm sandbox` (`serve --url-file`) |
| [0057](0057-questions-in-chat-thread-metrics.md) | Pending questions are answered from their row in the chat; a thread's **metrics** button shows per-instance totals (`GET /api/threads/:id/metrics`) |
| [0058](0058-cancel-thread.md) | **Stop** cancels a thread's queued and running messages (failed, "cancelled by the human"); running turns are aborted and cannot commit |
| [0059](0059-design-plugin-skills-only.md) | Anthropic's Design plugin enabled at project scope for its skills; its nine connectors denied in `.claude/settings.json` |
| [0060](0060-thread-centred-page.md) | The page centres on the thread: top bar with views and a Needs you drawer, rail with threads and an agent roster, the flow as an indented outline (supersedes the SVG tree of 0044), failures from stored status; `pnpm sandbox:demo` seeds every state |
| [0061](0061-live-sandbox-grouped-tools.md) | `serve --claude-bin`/`--worktrees` and `pnpm sandbox:live` run Claude agents with a scripted stand-in to see live states; a turn's tool calls group into one expandable row; asks read as waiting, not failed |
| [0062](0062-providers-chains-routers.md) | `config/models.json` gains providers, chains and routers; agents pick a fixed model, a fallback chain or a task router by name; chains skip cooling or over-limit models, classify errors, cool down with `Retry-After` and record every attempt |
| [0063](0063-standalone-agents-and-external-orchestrators.md) | Proposed: agents run on the server with their own subagents (Agent SDK); outside Claude sessions orchestrate through agentbus task tools; runs watchable live; the researcher takes tasks from other agents under gate guards |
| [0064](0064-task-store-event-log.md) | Tasks with A2A states and a stored per-task event log (`tasks`, `task_events`, schema v10), resumable by `seq` |
| [0065](0065-tasks-on-the-queue.md) | Tasks run as messages in their own thread `task:<id>`; `create_task`, `update_task`, `reply_task`, `cancel_task` held with the turn; `accepts_tasks_from:` gates who may hand a task; results reach an agent caller's inbox |
| [0066](0066-external-orchestrators.md) | Outside Claude sessions are `external:<name>` callers with a lasting hashed token (`pnpm cli external add`), reaching `/mcp/external` with `list_agents`, `create_task`, `get_task`, `watch_task` (milestones), `reply_task`, `cancel_task`; an `orchestrate` skill |
| [0067](0067-delegation-guards.md) | Delegation guards in Prolog over task facts: `task_depth/1` (3), `task_cycle/1`, `open_tasks/1` (3), `task_budget/1`; `max_budget_usd:` caps a task, budgets split down the chain and cost rolls up; `max_concurrent_tasks:` holds task starts at claim |
| [0068](0068-agent-sdk-runner.md) | `runner: sdk` runs a Claude agent through the Agent SDK (pinned 0.3.337): same worktree, session, prompt and agentbus; the gate as an in-process `PreToolUse` callback shared with `/gate`; one `TurnStream` for both runners; `maxBudgetUsd` from the task; the CLI runner stays the default for now |
| [0069](0069-agent-owned-subagents-researcher.md) | `subagents:` takes a list of names loaded from `agents/<agent>/subagents/*.md` (Claude Code format) and passed to the SDK as `agents`; the gate allows only those types; `agents/researcher` becomes the web researcher with `research-worker` and `citation-checker` |
| [0070](0070-watching-runs-live.md) | Runs are watched from `task_events`: page task API and per-task SSE (`id` = `seq`), `/external/stream` milestone lines for an `agentbus` plugin monitor (token from `AGENTBUS_TOKEN`), the page's Tasks view with the live run tree; task threads name worktrees `<agent>@task@<id>` |
| [0071](0071-first-real-research-run-fixes.md) | After the first real run: `external:` callers show in threads, task threads are titled by their input, the `citation-checker` returns the cited report as text for the lead to write (amends 0069), long subagent summaries fold |
| [0072](0072-desktop-stdio-bridge.md) | Claude Desktop reaches agents through `pnpm cli mcp-stdio <name>`, a stdio bridge to `/mcp/external` started inside WSL by `wsl.exe`; `external add --save` keeps the token in `data/externals/`; `pnpm skill:zip` packages the `orchestrate` skill |
| [0073](0073-task-workspace.md) | `create_task` takes an optional `workspace` (schema v11), normalised to its repo top and allowed by `workspaces:` in `agent.md` through `workspace_allowed/2`; the task's run works in its own worktree of that repo; a claude-code agent needs `workspace:` or `workspaces:` |
| [0074](0074-adding-an-agent-guide.md) | Adding an agent: `docs/guides/adding-an-agent.md` (design card, fields with their gate facts, prompt shape, checklist), a thin `add-agent` project skill with templates, and `test/agents-folder.test.ts` over the real `agents/`; `description` on every agent |
| [0075](0075-public-repo-docs-license.md) | Public repo: MIT license; the root README is a landing page; reference moves to `docs/guides/`, indexed by `docs/README.md`; `CONTRIBUTING.md` |
| [0076](0076-dev-agent-roster.md) | Agents for everyday development (`scout`, `architect`, `builder`, `reviewer`, `debugger`, `lead`) replace the demo agents; a task's first message shows its `Workspace:`; a task stays working while its subtasks are open; descriptions say "Use when …" |
| [0077](0077-agent-knowledge-researcher-method.md) | The researcher's method comes from eleven papers and four write-ups (notes in `agents/researcher/knowledge/papers/`): checklist brief, perspectives, six-field worker briefs, ledger, two-source key claims, one gap round, a verify-then-cite checker; it lives in three skills |
| [0078](0078-agent-skills.md) | `skills: [names]` loads `skills/<name>/SKILL.md`; the SDK runner loads the agent folder as a local plugin and enables only those skills, subagents preload theirs with `skills:`, the gate allows only own skills (`skill_allowed/1`); replaces the `knowledge/*.md` loader |
| [0079](0079-task-budget-wrap-up.md) | A task's run is told its budget, stops at 80% of it, then resumes once with the rest and a wrap-up message to finish with what it has |
| [0080](0080-foreground-subagents.md) | Claude agents run with `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` and their own subagents with `background: false`, so subagents and commands stay in the turn |
| [0081](0081-runner-registry.md) | One `runner:` key (`native`, `claude-cli`, `claude-sdk`; `route:` + `runner: cli \| sdk` still read); each runner kind declares the frontmatter fields it reads and its checks, a key for another kind is an error; the dispatcher picks the runner by name; `ClaudeRunnerSwitch` removed |
| [0082](0082-agent-code-tools.md) | Optional `agent.ts` default-exports `defineAgent({ tools })`; reloaded each turn by mtime; tools offered to native agents and on agentbus; gated as `custom_tool(Name, InputJson)` by `own_tool/2`, `risky: true` asks in tainted threads; run at once, not at commit |
| [0083](0083-agent-rules-restrict-only.md) | `agents/<id>/rules/*.pl` in module `agent:<id>` define `restrict(Action, Decision, Name)`; `decide/4` runs rule → restrict → taint → grant, the strictest answer replaces the decision only when stricter (`<id>:<Name>`); unknown decisions and errors deny; a broken file is `rules_error/0` for that agent only |
| [0084](0084-agent-code-hooks-runner.md) | `agent.ts` hooks: `context(turn)` (system section for native, before the message for Claude), `afterTurn(report, turn)` (observes, errors ignored); `runner: code` runs the agent's own `run(turn)` with gated `turn.tool(name, args)` and effects committed with the turn; a broken `agent.ts` now fails Claude turns too (amends 0082) |
| [0085](0085-agent-events-shared-code.md) | `agents/<id>/events.json` (shape of `config/events.json` without `to`) wakes that agent, names scoped `<agent>.<name>`, read at startup; no `shared/` loader: share code by importing it from `agent.ts`, shared rules are `rules/*.pl`, shared skills wait for a second user |
| [0086](0086-dev-agents-use-packages.md) | The dev agents use the packages: restrict-only rules for what their prompts say (no edits for scout and reviewer, `runs/` only for architect and researcher, the lead tasks only architect/builder/reviewer, no `--no-verify`, no delegation for leaf agents); `repo_commands`, `repo_outline` from `shared/` and the researcher's `search_knowledge`; the webhook `debugger.ci` |
| [0087](0087-ml-agent-roster.md) | Agents for training ML models: `ml-planner`, `data-generator`, `data-curator`, `ml-engineer`, `model-evaluator`, and an `ml-leakage` lens on `reviewer`; read tools reach the rules with their path (`read(Path, Dir)`), so only the evaluator reads the held-out folder (with approval); an agent's rules files add up (`restrict/3` multifile) |
| [0088](0088-first-real-ml-run-fixes.md) | After the first real ML run (UCI HAR): commit messages one line per `-m` with no shell syntax or co-author trailer, in every committing agent's prompt; the planner checks that every branch of the scored run had a leakage review; stage 1 publishes the held-out works list; the planner keeps a budget reserve and short turns |
| [0089](0089-builder-pushes-claude-branches.md) | `builder` may fetch, switch and push to `claude/` branches only (no force), install with pip and run a repo's `.venv/bin/python` and `pytest`, and use `rm`/`cp` inside its worktree and `curl` for downloads; `data-generator` and `ml-engineer` get the venv's tools too |
| [0090](0090-task-trees-and-ops-agent.md) | Cancelling a task cancels every open task below it; a caller may cancel and read tasks below its own; `list_tasks`/`get_task` with subtasks for outside sessions and agents; `manages_tasks: true` and `external:*`; the read-only `ops` agent, which hands bugs to `debugger` or `lead` as tasks |
| [0091](0091-ops-ships-and-updates-server.md) | `ops` pushes a reviewed agent branch to `claude/`, opens and merges its PR (no force, no admin), and applies it with `apply_update`: the server pulls main fast-forward, installs and builds what changed, and restarts after running turns end; autonomy comes from the caller's request |
| [0092](0092-four-open-tasks.md) | A caller may have 4 open tasks, not 3, so an outside session running two efforts can still reach `ops` |
| [0093](0093-outside-approvals-and-cancel-dismissal.md) | Cancelling or failing dismisses a thread's pending approvals and questions and voids unused grants; stale ones are swept at startup and refused; an outside caller granted from the CLI lists and decides approvals in its own task trees; `decided_by` records who |
| [0094](0094-claude-push-deny-and-token-reads.md) | Claude's own `git push` deny is dropped for agents whose `bash:` lists `git push` (their rules decide where); the gate denies read tools on `data/externals/` and `*.token` |
| [0095](0095-updates-keep-agent-notes.md) | `apply_update` keeps agents' memory notes (`--autostash`, `agents/*/memory/` not counted as dirty); the builder may `git merge origin/main`; ops tasks the builder to update a conflicting PR branch and pushes it as a fast-forward |
| [0096](0096-teams.md) | Teams: `teams/<id>/team.md` (name, description, lead, members, charter), one team per agent, `team:<id>` addresses resolve to the lead, gate facts `team/1`, `team_lead/2`, `team_member/2`; teams `dev` and `ml`; the page groups agents by team |
| [0097](0097-user-and-soul-files.md) | `user/USER.md` (the human's directives, shared, 4,000-character cap) and optional `agents/<id>/SOUL.md` (voice) join every prompt after the role; agents propose preferences with `ask_human` and never write either file; no new gate rule, since edits stay in worktrees |
| [0098](0098-every-agent-has-a-soul.md) | Every agent has a `SOUL.md` (stance, voice, when unsure; under 1,200 characters, no steps), checked by the folder test; procedure stays in `agent.md` |
| [0100](0100-capabilities.md) | Capabilities: `capabilities:` in `agent.md` opts into an MCP server per turn from `src/capabilities/` (Claude runners: `--mcp-config` / `mcpServers`; native: our MCP client, tools named `mcp__<cap>__<tool>`); gate `capability_denied/2`, `capability_allowed/2`, risky tools ask when tainted; first one `browser` (Playwright MCP, isolated, headless), on `debugger`, `builder`, `researcher` |
| [0101](0101-ui-quality-team.md) | Team `ui` (lead `ui-lead`, `ux-evaluator`, `ui-designer`; `builder` builds across teams after the caller approves a design); the evaluator and designer use the `browser` capability on local pages only, the designer also its `runs/` mockups through the new `file_urls` option; `pnpm sandbox:ui [port] [minutes]` serves the live demo page and stops itself |
| [0102](0102-agents-tab-by-team.md) | The Agents tab groups agents by team like the rail (`rosterGroups()`, broken agents kept in their team), lead first with a badge, **No team** last, and a summary line that jumps to each team; built by the `ui` team end to end |
| [0103](0103-agent-details-soul.md) | The agent details drawer shows **Role** (`agent.md`), **Soul** (`SOUL.md` as markdown) and **Memory** in prompt order; object-valued frontmatter (`subagentDefs`, `skills`, `capabilities` with options) prints by name; `<!-- msg:… -->` memory tags hidden; `USER.md` still not shown |
| [0104](0104-task-routes-on-agent-cards.md) | Agent cards show "Takes tasks from" (`accepts_tasks_from` in words) and "Hands tasks to" (`hands_task/2` in `rules/reach.pl`: `decide/4` on `create_task` outside any task, so team routes and the agent's own rules count); the message rows show only for agents with `can_message` |
| [0105](0105-top-bar-on-phones.md) | Below 700 px the top bar hides the title, shows **Needs you** as its count and the connection as its dot (names kept for screen readers and tooltips), tightens spacing and lets the views scroll inside the bar, so the page fits from 390 px |
| [0106](0106-devserver-capability.md) | Capability `devserver`: commands declared by name in `agent.md` (`{port}`, optional `url_file`, no shell) start in the worktree on a free port; `devserver_start` (risky) waits until it answers and returns the URL, `devserver_stop`, `devserver_logs`; all stopped at turn end; on `ux-evaluator` and `ui-designer`, so the UI team starts its own page |
| [0107](0107-threads-view-on-phones.md) | Below 700 px the Threads view is one column: the rail opens as a drawer from the left (**Threads** in the thread header), the header and composer wrap, phone touch targets are 44 px; card footers wrap at every width (the approval card's **Approve** fits in the Needs you drawer), and every drawer keeps Tab inside |
| [0108](0108-workflows.md) | Workflows: folders of markdown of any shape (`WORKFLOW.md` plus files, groups and sub-workflows), attached by name with `workflows:` in `agent.md`/`team.md`; the router is built from frontmatter on every `read_workflow`; gate `own_workflow/2`; team `dev` runs `dev-change`; no engine yet |
| [0109](0109-server-close-drops-connections.md) | Closing the server drops open connections (`closeAllConnections`), so live streams (`/api/events`, `/external/stream`) no longer hang a restart; the restart gives up on closing after 10 s and goes on to respawn |
| [0110](0110-workflow-lookup-and-live-sub-paths.md) | An agent's workflow names resolve to its folder, then its team's, then the shared one (`resolveWorkflow` takes an ordered owner list); `own_workflow/2` holds root names and the gate allows any path below one, the tool answering for a missing sub-workflow (supersedes the Lookup and Gate bullets of 0108) |
| [0111](0111-one-status-source-single-placement.md) | One status source, one place per pending item |
| [0112](0112-page-routes-in-the-url.md) | The page's view and selection live in the URL |
| [0113](0113-failure-card-task-tree-timeline-meters.md) | Failure card, task tree, agent sections, timeline and budget meters |
| [0114](0114-reply-anywhere-in-the-task-tree.md) | `reply_task` works on any waiting task a caller created or that sits below one (any task with `manages_tasks`); the reply's `message` event records `via` (`ancestor <id>` or `manages_tasks`); approvals unchanged (amends 0065 and 0090) |
| [0115](0115-thread-summary-and-workflows-api.md) | `GET /api/threads` adds cost (turn sum or task sum, whichever is larger, never both), budget, active agents, last agent, needs-you count and failed; `GET /api/workflows` and `/api/workflows/:name` share `src/workflow-list.ts` with the CLI, and a workflow's steps are its root files in router order |
| [0118](0118-session-subscriptions-wake-hook.md) | Each outside Claude session is a subscriber (`x-agentbus-session`); `subscribe` to `task:`, `agent:`, `thread:task:` inside its own task trees; notices from stored cursors come with every result; a `Stop` hook (`async`, `asyncRewake`, `wait-notices`) wakes an idle session on actionable ones |
| [0124](0124-claim-subscriptions-from-transcript.md) | The Stop hook reads the session's own transcript for successful `create_task`, `subscribe` and `unsubscribe` calls and moves them onto the session with `POST /external/subscriptions`, since Code-tab calls can arrive through the Windows app's bridge without a session id (amends 0118) |
| [0122](0122-workflow-kinds.md) | Workflow kinds: `kind:` in `WORKFLOW.md`, one file per kind in `src/workflow-kinds/` and one panel per kind on the page |
| [0119](0119-verification-loop-workflows.md) | Verification-loop workflows: `max_iterations` (3, cap 5), `on_exhausted`, `budget_usd`, `protected_paths`; files with `role: maker \| verifier`, `check`, `criteria`; the router tells the lead how to loop; iterations, verdicts and outcome derived from subtasks for the page; `verifier` agent and `verify-change` for team `dev` |
| [0120](0120-adaptive-workflows.md) | Adaptive workflows: a planner sizes a stored, versioned plan from a step library (`when:` files); plans checked in code, approved by policy, run and revised through `get_plan`/`set_plan`/`update_plan` gated by `adaptive_workflow/2`; `adaptive-change` in team `dev` |
| [0123](0123-kind-run-steps.md) | A workflow kind may say where an open run is (`runStep`): a loop gives its phase and iteration, an adaptive run its current plan step and progress; other kinds keep the 0115 rule |
| [0125](0125-scoped-agent-memory.md) | Scoped agent memory: notes in `data/memory/<agent>/` (injected root, `--memory`), role and per-project topics, an index in the prompt with `always` topics inlined, `remember`/`recall`/`forget` with a scope the gate sees, caps, legacy `MEMORY.md` and `pnpm cli memory import` |
| [0126](0126-feedback-on-task-results.md) | Feedback on task results: `give_feedback` on agentbus, one record per giver and task (schema v17); non-trivial feedback becomes a triage task for the `handles_feedback` agent in the giver's tree; memory notes from feedback always ask (`amend_memory/4`) |
| [0127](0127-shared-skills-architecture-fit.md) | Shared skills in `shared/skills/`, listed as `shared:<name>` and loaded as a second plugin; four skills sizing architecture to the project (tiers T0 to T3 from signals, conventions, incremental restructuring, baseline guardrails) on the dev agents, and a reviewer `scope-and-abstraction` lens |
| [0128](0128-feature-modules-tool-call-chain.md) | Feature modules in `src/features/` listed in one registry that core loops over; ports stay `Store`, `ModelAdapter`, `AgentRunner`, `Gate` plus a `Clock`; every tool call runs one staged interceptor chain (`src/chain/`); gate is the PDP, chain and hooks the PEPs, facts the PIP; landed in phases (1a, 1b, 2–9) |
| [0129](0129-chain-audit-before-execute.md) | Chain stages: … approvals → limits → budget → audit → execute → metrics; execute applies the effect then continues, so metrics see the outcome; after the gate a step denies by result, never by stopping (supersedes 0128's stage order) |
| [0130](0130-feature-contract-slots.md) | Feature contract slots from moving feedback: `facts(spec)` with declared names, `offered`, `term` and a `terms` map by kind, `FeatureAction` with `isFeatureAction`, gate input built at gate time, `ExternalPart`, `CliCommand`, typed routes and migrations, a registry built on first use |
| [0131](0131-dev-agent-limits.md) | Dev agent limits raised: builder $6 with `git grep`, `git mv`, `pnpm test:e2e`, `pnpm build:web`, `pnpm format`; reviewer `git grep`; lead $20; test-writer 50 turns; ops runs install, `pnpm check` and `pnpm test:e2e` on a branch before merging it |
| [0132](0132-feature-context-slot.md) | Feature slots from moving memory: `context(spec, turn)` sections joined into `AgentSpec.featureContext`, `flags` for a feature's CLI command, `agentView` for `GET /api/agents/:id`; memory tools now follow the built-in tools |
| [0133](0133-questions-feature-module.md) | Questions as a feature module: `ask_human`, answering, `pnpm cli questions`/`answer` and `/api/questions` in `src/features/questions/`, no new slot; the store, dismissal and held questions stay core; `ask_human` and its usage lines now follow feedback's |
| [0134](0134-feature-modules-approvals.md) | Approvals as a feature module: `list_approvals`, `decide_approval`, `/api/approvals` and `pnpm cli approvals`/`approve`/`reject` in `src/features/approvals/`; new `ExternalTool.offered` keeps the tools for granted callers; `settle`, `decideApproval`, the stores and `external grant` stay core; `pnpm golden:record` |
| [0135](0135-feature-modules-workflows.md) | Workflows as a feature module: `read_workflow`, the `## Workflows` block, `pnpm cli workflows` and `/api/workflows` in `src/features/workflows/`, registered first, no new slot; the workflow library, the `workflows:` key and the workflow facts stay core; tool-order and usage-position interims until phase 7 |
| [0136](0136-feature-modules-plans.md) | Plans as a feature module: the plan tools and checks, migration v16, `pnpm cli plan` and `GET /api/tasks/:id/plan` in `src/features/plans/`, registered after `workflows`; a CLI command's `run` may return its exit code and gets `err`; both phase 6 interims removed; the plans store, adaptive settings and plan view stay core |
| [0137](0137-feature-modules-tasks.md) | Tasks as a feature module, sub-phase 8a: the six agent task tools with their parsing, gate term, guards, facts and effect in `src/features/tasks/`, registered first; `prepare` may return `team` and `execute` gets the chain state; the task effect file joins the pep-coverage effect allow-list; the task `Action` variants, task-service, task-guards, tasks.ts, task views and the three task frontmatter keys stay core |
| [0138](0138-feature-modules-tasks-external.md) | Tasks as a feature module, sub-phase 8b: the seven `/mcp/external` task tools and the six `/api/tasks` routes move into the tasks feature's `external` and `routes` slots; `ExternalTool.call` gets an optional abort `signal`; `featureTaskView` in core; the stdio bridge lists the tasks part only (its missing feedback tools are a later PR); `MAX_WAIT_SECONDS` moves to an import-free `task-limits.ts`; the notice tools and `/external/*` routes stay core |

## Template

```markdown
# NNNN. Title

- Status: proposed | accepted | superseded by NNNN
- Date: YYYY-MM-DD

## Context

What problem or force makes this decision necessary.

## Decision

What we will do.

## Consequences

What becomes easier, what becomes harder, and what we must watch for.
```
