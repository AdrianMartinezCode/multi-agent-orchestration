# Antigravity CLI (`agy`) probe facts

What `runner: antigravity-cli` relies on. The design that uses these is in
[the spec](../../plan/antigravity-cli/spec.md).

## Probe facts (agy 1.6.4, run 2026-12-24)
- `--settings` replaces `permissions.allow`.
- With no working hook, both default mode and `accept-edits` wrote inside the worktree; `accept-edits` also wrote in another folder under `/tmp` (not repeated in default mode); a write elsewhere under the home folder was blocked. In default mode, commands ran with hook approval and were blocked when it crashed. With `agentMode` unset headless uses `auto` and a crashed hook lets commands run.
- MCP works with `mcp(bus_turn/*)`, hook working or crashed. MCP config: `{"mcpServers":{"bus_turn":{"serverUrl":"http://127.0.0.1:PORT/mcp","headers":{"Authorization":"Bearer ..."}}}}`.
- Symlinked `.agents/*.json` are NOT followed: the hook never ran, silently. `--add-dir DIR` loads `DIR/.agents/hooks.json` and `mcp_config.json`.
- `${VAR}` is not expanded in MCP headers. The hook and commands inherit our environment.
- Hook stdin: `toolCall {id,name,args}`, `conversationId`, `rootConversationId`, `cwd`. Hooks fire for subagent tool calls. A hook deny beats an allow rule and the model sees the reason. A failing hook (crash, timeout, bad JSON) fails open.
- A repo `.agents/hooks.json` also runs; its `auto_approve` does not beat our deny, but if ours crashes the command runs. A repo `.agents/mcp_config.json` and the global `~/.gemini/config/mcp_config.json` also load. Repo `.gemini/settings.json` and `.agents/settings.json` allow-all rules loosened nothing.
- Stream (NDJSON): `init`, `step_update`, `result` (conversation_id, status, response, usage, num_turns, error). `init` has `conversation_id` beside its body: `{"event":"init","conversation_id":"c","init":{"model":"m","cwd":"/abs/worktree","tools":["..."],"permission_mode":"..."}}`; the other two have it inside. Tool step: `{"event":"step_update","step_update":{"conversation_id":"c","step_index":2,"state":"ACTIVE","step_type":"tool","tool_name":"read_file","duration_seconds":0,"tool_info":{"name":"read_file","parameters":{"Path":"p"},"output":"..."}}}` (state ACTIVE, DONE or ERROR). A call the hook denies, or an allowed one that fails (an MCP tool returning an error does), ends in `ERROR` with `tool_info.error {type, message}`. Other step_update fields: step_type `agent_response`, text_delta, usage, subagent_info. A refused tool turn can end `SUCCESS`, exit 0, empty response, reason only on stderr.
- `result.usage` adds up over the whole conversation, resumed turns included (an earlier note here said per turn; that was wrong): turn 1 gave input 18025, output 2, cache read 0; turn 2 of the same conversation gave 20433, 4, 15829. `num_turns` counts up.
- Per model call usage is on `step_update.usage` of `agent_response` steps (which may have no `text_delta`, when the model only called tools): turn 2's was input 2408, output 2, cache read 15829. So `input_tokens` excludes cache reads; `total_tokens` was input + output. No cost field.
- Resuming an unknown conversation gives one `result` line (status `ERROR`, `error: conversation "ID" not found`, zero usage), no `init`, exit 1.
- agy opens `GET /mcp`. A stream that closes makes it drop the server after 5 retries (`standalone SSE stream: exceeded 5 retries without progress`); answering 405 works.
- stdin input works (140 KB fine). `-p -` does not read stdin; bare `-p` swallows the next flag.
- Policy (https://antigravity.google/docs/faq): headless use of the unmodified CLI from another harness is permitted; using its OAuth credentials elsewhere, using it as a raw model proxy, and pooling accounts are not. The old `gemini` CLI stopped serving personal accounts on 2026-06-18.
- Only tested against the fake: signed-out and quota output.
- agy approves a call only when the hook answers `{"decision":"auto_approve"}`; `allow` was never tested.
- Tool arguments captured from the real CLI after the spec was written:
  - `edit_file` `{Path, Target, Replacement}`, all strings; one call replaced every occurrence. Its stream step carries only `Path`.
  - `read_file` `{Path, StartLine?, EndLine?}`, the line numbers as numbers.
  - `search_web` `{query}`, a string; its stream step carries `query`.

## Turns through the runner (agy 1.6.4, 2026-12-24)
Five real turns passed through `runner: antigravity-cli` with the model `gemini-4-hydrogen-low`: work with a commit and a message, a resumed conversation, forbidden actions denied, a web search, and the agentbus tools. `agy models` lists the model slugs.

## From the official hooks page (read 2026-12-24)
Source: <https://antigravity.google/docs/hooks>. The `hooks.json` format below ran on the real CLI; the optional arguments were not tried.
- `hooks.json` maps a hook name to its events: `{"name":{"PreToolUse":[{"matcher":"*","hooks":[{"type":"command","command":"...","timeout":30}]}]}}`. The command runs through `sh`; `matcher` `""` or `*` is every tool.
- A missing or non-zero command, a timeout, invalid JSON or an unknown decision fails open. A decision left out means `allow`.
- It lists optional arguments the tool map does not accept, so a call using one is denied: `read_file` `ByteOffset`; `write_file` `Append`, `ArtifactMetadata`; `edit_file` `ArtifactMetadata`; `search_web` `domain`.
