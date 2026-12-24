# SPEC: `runner: antigravity-cli`

## Goal and non-goals
An agent on this runner runs its turns through the real signed-in `agy` binary, with the same worktree, gate, agentbus, task and page behaviour as a `claude-cli` agent. If the gate cannot decide a call, the turn fails and nothing commits.
Non-goals: no change to existing agents, runners or gate decisions; no sample agent; never `agy` as a model provider in `config/models.json`; never read or copy its credentials; never `--dangerously-skip-permissions`; never touch or check the human's settings. v1 has no subagents, skills, capabilities, fallback models or effort `none`.

## Design
Model: `ClaudeCodeRunner` (`src/adapters/claude/runner.ts:68`) and its fake-binary test (`test/claude-runner.test.ts:32`). Adapter in `src/adapters/antigravity/`; shared process/sample/throttle/workdir in `src/adapters/headless/`. `TurnStream` is not shared.
New route `antigravity`, reached only by `runner:` (like `code`, `runners.ts:75`). `POST /gate/antigravity` decides through `decideToolUse` (`gate-route.ts:70`). agy approves a call only when the hook answers `{"decision":"auto_approve"}` (`allow` was never tested), so the route replies `auto_approve` for an allowed call and `deny` otherwise.

Turn flow: (1) load spec, worktree, open turn as `runner.ts:77-97`; (2) refusal checks, write run files, preflight the hook; (3) spawn `agy`; (4) follow the stream, then `commitTurn` or fail.

Command: `agy --print= --input-format stream-json --output-format stream-json --model M [--effort E] [--conversation ID] --add-dir RUN_DIR --settings JSON` (RUN_DIR is the turn's own temp folder, see "Config files"). Prompt on stdin as ONE line `{"event":"user","message":{"content":"..."}}`. Never `-p -` or bare `-p`.
Settings JSON has `"agentMode": ""` (default mode; NEVER leave it unset, headless then uses `auto` where a crashed hook lets commands run) and `permissions.allow: ["mcp(bus_turn/*)"]`. No `--mode accept-edits`. `--settings` replaces the user's allow list.

### Config files (nothing in the worktree, no symlinks)
Real files `.agents/hooks.json` and `mcp_config.json` in a fresh folder per turn, `mkdtemp` of `agentbus-agy-` in the OS temp folder (0700, files 0600), loaded by `--add-dir` and removed at turn end. Nothing in or near a worktree or the data folder holds the token. A server killed mid-turn leaves its folder behind, with a dead token; nothing cleans it up but the OS. The turn token is in the environment as `AGENT_TURN_TOKEN` (`args.ts:10`) for the hook, and literally in the MCP header inside `mcp_config.json` (no `${VAR}` expansion there); it is never on a command line. The MCP server is named `bus_turn`, not `agentbus`. Because `--add-dir` makes that folder part of agy's workspace, the gate denies reading, searching and editing it, and the runner checks on every tool step that the file hashes are unchanged, else stops the turn.

### Refuse to start (error names the file)
The worktree has its own `.agents/hooks.json`, `.agents/plugins/` or `.agents/mcp_config.json` (a repo hook runs too, and can let a command run if ours crashes), or a global `~/.gemini/config/hooks.json` exists (only test for existence).

### Fail-closed layers
1. Hook script: posts stdin to the server; any error, bad reply, non-200 or its own 20 s deadline prints `{"decision":"deny","reason":...}`. agy hook timeout 30 s.
2. Preflight each turn: run the script with a call that must be denied; anything else fails the turn before agy starts.
3. Default mode with the single allow rule `mcp(bus_turn/*)`; `/mcp` gates each tool itself (`mcp/server.ts:87`).
4. Ledger (essential: agy can silently never load our hook, so the preflight alone proves nothing). The gate route records every hook call on the open turn. The runner stops the turn, permanently (no retry, held sends dropped), if a tool step has no matching allow decision: check on the `ACTIVE` step where possible, and again on `DONE`, on `result`, or after 35 s. Stream steps carry NO call id and `parameters` can omit fields the hook saw: match on tool name plus key argument (path, command, MCP server and tool) and count. Needs a test where the fake agy runs tools without ever calling the hook.
Accepted leftover risk (state it in ADR and guide): if the hook dies, one write inside the worktree or under `/tmp` may land before the ledger stops the turn; the runner never commits it; shell commands stay blocked.

### Tool map (server side, to the Claude names the rules use)
| agy (args) | Gate tool |
|---|---|
| `run_command` {CommandLine, WaitMsBeforeAsync, toolSummary; docs: IsDaemon, BypassSandbox, NotificationTimeoutSeconds} | `Bash`; deny when IsDaemon or BypassSandbox is true |
| `read_file` {Path} | `Read` |
| `write_file` {Path, Content, Overwrite} | `Write` |
| `edit_file` (args not captured) | `Edit`, only with argument names listed in agy docs, else deny naming the unknown argument |
| `search_web`, URL reader if documented | `WebSearch`, `WebFetch`, same rule for args |
| `invoke_subagent` {Prompt, Role, TypeName} | `Agent` (denied: no `subagents` fact) |
| `call_mcp_tool` {ServerName, ToolName, Arguments} with ServerName `bus_turn` (or `mcp_bus_turn_*`) | `mcp__agentbus__TOOL` |
| everything else, incl. agy `send_message`, browser, knowledge, `schedule`, `define_subagent`, permission requests, other MCP servers | deny |

Do NOT guess names for grep, glob or folder listing (the model has none). Map only names seen or documented. `toolSummary` is ignored; a missing path or command, or any other unknown argument, is a deny naming it. A command working directory outside the worktree is denied. An `ask` becomes a deny telling the agent to end its turn (`gate-route.ts:40`). Subagent calls arrive with their own `conversationId` and the parent `rootConversationId`.

### Secrets (new Prolog rules, only for `route(Agent, antigravity)`)
`agy_secret_path` (invariant deny): reads, edits or command words naming `.env`, `.env.*`, `.gemini/`, also glued to an option's letters (`-f.env`), and any command with an unquoted `{`, `$'` or `$"`, or a variable or parameter expansion (`$NAME`, `${…}`, `$1`, `$?`) unquoted or in double quotes, which the shell rewrites into words the gate cannot read (a `$` in single quotes or after a backslash stays literal). `agy_config_path` (invariant deny): reads, edits or command words naming `.agents/`. `agy_search_root` (firm deny): searches rooted outside the worktree. `secret_path/1` also denies every agent a read or edit path, or a command word, containing `agentbus-agy-`. The limit: agents run as the same OS user, so this protects against accidents and simple attempts, not against an agent allowed to run arbitrary readers over the whole disk (a search or glob that starts above the folder and does not spell its name still reaches it). A tool `Path` that goes through a symlink is denied by the tool map: the rules match a path as text. Existing rules for the human's Claude notes apply via mapped names. `risky/1` (`gate.pl:279-280`) gains `antigravity`.

### System prompt, budgets, errors
No system-prompt flag: the prompt goes at the start of the first message under `[runtime] Your instructions`; when its hash changes send it again (`claudePrompt`, `args.ts:125`). Do not write `GEMINI.md` (a global `~/.gemini/GEMINI.md` would load; say so in the guide). A resumed run failing before `init` clears the session.
`max_budget_usd` is a load error ("agy reports no cost"); `costUsd` stays unset; never a made-up cost. A parent task budget cannot stop this agent's own turns. Limits: 15 min timeout, turn limits, `max_concurrent_tasks`.
`store.fail` at once, no retry (`runner.ts:137`): missing binary (ENOENT); signed out (after a failure, `agy login --status` is not 0); unknown model (exit 1, `result.status:"ERROR"`, `error:"invalid model selection ..."`, before any init); quota (stderr/status quota patterns, text unverified). `SUCCESS` with an empty response fails showing the stderr tail, unless the turn holds sends, questions or task changes and stderr is empty. Other errors keep the 3 attempts.

### Frontmatter
Read: common fields, `workspace`, `workspaces`, `bash`, `web`, `effort` (low to max). Required: `model` (one slug, no chain) and a workspace. Load error: `max_budget_usd`, `subagents`, `skills`, `capabilities`, `fallback_model`, `tags`.

## Probe facts (agy 1.6.4, run 2026-12-24)
- `--settings` replaces `permissions.allow`.
- With no working hook, both default mode and `accept-edits` wrote inside the worktree; `accept-edits` also wrote in another folder under `/tmp` (not repeated in default mode); a write elsewhere under the home folder was blocked. In default mode, commands ran with hook approval and were blocked when it crashed. With `agentMode` unset headless uses `auto` and a crashed hook lets commands run.
- MCP works with `mcp(bus_turn/*)`, hook working or crashed. MCP config: `{"mcpServers":{"bus_turn":{"serverUrl":"http://127.0.0.1:PORT/mcp","headers":{"Authorization":"Bearer ..."}}}}`.
- Symlinked `.agents/*.json` are NOT followed: the hook never ran, silently. `--add-dir DIR` loads `DIR/.agents/hooks.json` and `mcp_config.json`.
- `${VAR}` is not expanded in MCP headers. The hook and commands inherit our environment.
- Hook stdin: `toolCall {id,name,args}`, `conversationId`, `rootConversationId`, `cwd`. Hooks fire for subagent tool calls. A hook deny beats an allow rule and the model sees the reason. A failing hook (crash, timeout, bad JSON) fails open.
- A repo `.agents/hooks.json` also runs; its `auto_approve` does not beat our deny, but if ours crashes the command runs. A repo `.agents/mcp_config.json` and the global `~/.gemini/config/mcp_config.json` also load. Repo `.gemini/settings.json` and `.agents/settings.json` allow-all rules loosened nothing.
- Stream (NDJSON): `init`, `step_update`, `result` (conversation_id, status, response, usage, num_turns, error). `init` has `conversation_id` beside its body: `{"event":"init","conversation_id":"c","init":{"model":"m","cwd":"/abs/worktree","tools":["..."],"permission_mode":"..."}}`; the other two have it inside. Tool step: `{"event":"step_update","step_update":{"conversation_id":"c","step_index":2,"state":"ACTIVE","step_type":"tool","tool_name":"read_file","duration_seconds":0,"tool_info":{"name":"read_file","parameters":{"Path":"p"},"output":"..."}}}` (state ACTIVE, DONE or ERROR). A call the hook denies, or an allowed one that fails, ends in `ERROR` with `tool_info.error {type, message}`. Other step_update fields: step_type `agent_response`, text_delta, usage, subagent_info. A refused tool turn can end `SUCCESS`, exit 0, empty response, reason only on stderr.
- `result.usage` is a running total over the whole conversation, resumed turns included; `num_turns` counts up. Per model call usage is on `step_update.usage` of `agent_response` steps (which may have no `text_delta`). `input_tokens` excludes cache reads; `total_tokens` was input + output. A turn's metrics are the sums over its steps, the context size comes from the last one. Of the token counts, only input, output and cache-read are stored. No cost field.
- Resuming an unknown conversation gives one `result` line (status `ERROR`, `error: conversation "ID" not found`, zero usage), no `init`, exit 1.
- agy opens `GET /mcp`. A stream that closes makes it drop the server after 5 retries; answering 405 works.
- stdin input works (140 KB fine). `-p -` does not read stdin; bare `-p` swallows the next flag.
- Policy (https://antigravity.google/docs/faq): headless use of the unmodified CLI from another harness is permitted; using its OAuth credentials elsewhere, using it as a raw model proxy, and pooling accounts are not. The old `gemini` CLI stopped serving personal accounts on 2026-06-18.
- Only tested against the fake: signed-out and quota output.

## Pieces (in order)
1 file move (importers: `runner.ts:23-27`, `sdk-runner.ts:38`, `main/cli.ts:3`, tests).
2 runner kind: `runners.ts`, `agent-spec.ts:5,129`, new `worksInFolder(route)` used at `definitions/agents.ts:155` and `git/workspace.ts:44,51`; frontmatter rules above; stub runner in `stack.ts:246` that fails "not ready". Accept: config tests pass (each rejected field, a chain or no model names the field; a task naming a workspace is accepted), existing agents load the same.
3 gate route: `antigravity/tool-map.ts`, `http/antigravity-gate-route.ts`, `http/app.ts:123,392`, `hookCalls` on `OpenTurn` (`turns.ts:13`). Test `test/antigravity-gate.test.ts` (copy `test/gate-hook.test.ts`): each call gets the same decision as a Claude agent; unknown tool or argument, other MCP server, outside cwd denied; bad token 401; `.env`, `.gemini/`, `.agents/`, `agentbus-agy-` paths, Claude notes denied.
4 rules: `rules/features/antigravity.pl`, `rules/core/gate.pl` (strengths, `feature_order` with it BEFORE `tools`, `risky`), `tools.pl:6`; re-record inventory (`INVENTORY_RECORD=1 pnpm vitest run test/rules-inventory.test.ts`), rules golden and `test/features/store-golden.json`. Accept: no existing decision changes.
5 `antigravity/gate-hook.mjs`, `antigravity/run-files.ts`; `test/antigravity-hook.test.ts`: server down, 500, bad JSON, hang, no token all print deny.
6 `antigravity/args.ts`, `antigravity/stream.ts`; fixtures shaped as above; metrics have no cost.
7 `antigravity/runner.ts` replaces the stub, `test/fixtures/fake-agy.mjs`; `test/antigravity-runner.test.ts`: good run commits sends, stores steps and tokens without cost; second message uses `--conversation`; changed prompt is sent; failed preflight never spawns agy; refusal files; tool step with no decision, or denied but ran, or hook never called: stop, drop sends, no retry; changed run files fail; SUCCESS with empty response fails with stderr; timeout and cancel as Claude; token file removed after any end and token on no command line.
8 `antigravity/diagnose.ts`, runner, `stack.ts` options for bin and timeout: the error cases above, one attempt each.
9 page and CLI: `web/src/wire.ts:62`, `AgentCardView.tsx:72`, `cli/models-command.ts:63`: badge `antigravity`, `pnpm cli models` lists the agent as `(antigravity-cli)`.
10 ADR 0179 (open PRs: none; origin/main ends at 0178; recheck before finishing) and index row, `docs/guides/antigravity-agents.md`, `adding-an-agent.md:31,66,67`, `docs/architecture.md:259`, CLAUDE.md status.
