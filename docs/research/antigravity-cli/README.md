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
- Stream (NDJSON): `init` (model, cwd, tools, permission_mode, conversation_id), `step_update`, `result` (conversation_id, status, response, usage, num_turns, error). Tool step: `{"event":"step_update","step_update":{"conversation_id":"c","step_index":2,"state":"ACTIVE","step_type":"tool","tool_name":"read_file","duration_seconds":0,"tool_info":{"name":"read_file","parameters":{"Path":"p"},"output":"..."}}}` (state ACTIVE or DONE). Other step_update fields: text_delta, usage, subagent_info. A refused tool turn can end `SUCCESS`, exit 0, empty response, reason only on stderr.
- Usage looks per turn across `--conversation` resumes (same id); `num_turns` counts up. Whether input_tokens includes cache reads is unclear; total_tokens was input + output. Store raw fields (input, output, thinking, cache_read, total), derive nothing. No cost field.
- stdin input works (140 KB fine). `-p -` does not read stdin; bare `-p` swallows the next flag.
- Policy (https://antigravity.google/docs/faq): headless use of the unmodified CLI from another harness is permitted; using its OAuth credentials elsewhere, using it as a raw model proxy, and pooling accounts are not. The old `gemini` CLI stopped serving personal accounts on 2026-06-18.
- Only tested against the fake: signed-out and quota output.
- agy approves a call only when the hook answers `{"decision":"auto_approve"}`; `allow` was never tested.
