# 0027. How the runner invokes Claude Code: flags, permissions, environment

- Status: accepted
- Date: 2026-12-01

## Context

The iteration 3 plan left four points the docs do not state. E3 began with a probe: the real CLI (2.1.333, model haiku) run by our real server against `/gate` and `/mcp` in a scratch repo.

| Question | Answer from the probe |
| --- | --- |
| Does a PreToolUse `allow` let `Bash`/`Edit` run under `dontAsk`? | Yes. `ls` ran and an `Edit` applied with no `permissions.allow`; a hook `deny` blocked `git push` and Claude saw "denied by bash_allowed". |
| Is `--verbose` required with `-p --output-format stream-json`? | Yes: "Error: When using --print, --output-format=stream-json requires --verbose". |
| Which `--setting-sources` keeps the user's settings out? | Without it the user's own `UserPromptSubmit` hook ran. `--setting-sources ""` loads no settings files; hooks and permissions from `--settings` and servers from `--mcp-config` still apply. |
| Does matcher `*` cover MCP tools? | Yes: the hook fired for `mcp__agentbus__send_message`. |

Two more findings:

- **MCP tools are deferred.** Claude first calls `ToolSearch` to load their schemas; the gate denied it as an unknown tool and the send never happened. `ToolSearch` now belongs to `read_only_tool/1` (amends ADR 0022).
- **A parent Claude Code session leaks into children.** Running `serve` from inside Claude Code passes `CLAUDECODE`, `CLAUDE_CODE_SESSION_ID`, a messaging socket and more to the child.

## Decision

Each turn runs:

```
claude -p --output-format stream-json --verbose [--resume <id>] [--model <m>]
  --append-system-prompt <prompt> --settings <json> --mcp-config <json>
  --strict-mcp-config --permission-mode dontAsk --setting-sources ""
```

- The prompt goes on **stdin** (a body starting with `-` cannot be read as a flag) and the turn token in the **`AGENT_TURN_TOKEN`** env var, referenced as `${AGENT_TURN_TOKEN}` in the hook and MCP headers (`allowedEnvVars` for the hook). Neither is on the command line.
- **`dontAsk`**: anything that would prompt is denied, so a run never waits. Our gate decides through the hook.
- **`--settings`** holds the hook (ADR 0021) and a second-layer `permissions.deny`: `Read(**/.env)`, `Read(**/.env.*)`, `Bash(git push:*)`. The probe confirmed a `--settings` deny blocks `Read(.env)` with `--setting-sources ""`.
- **Not `--bare`**: it turns off hooks passed with `--settings`.
- **Environment**: ours minus every `CLAUDE*` variable except `CLAUDE_CODE_OAUTH_TOKEN` and `CLAUDE_CONFIG_DIR`, plus the token.
- **Outcome**: commit only on exit 0 with a `result` of subtype `success`. An error result, non-zero exit, no result, a non-JSON line, agentbus not `connected` in `system/init`, or the timeout (15 minutes) releases the message. One API reply arrives as several `assistant` lines with the same `message.id`; each new id is one `model_call` event.

## Consequences

- Runs are reproducible regardless of the user's own Claude Code settings, hooks, plugins or `CLAUDE.md` files.
- The workspace repo's `.claude/settings.json` and `.mcp.json` are ignored too, so a repo cannot add hooks or servers to an agent's runs.
- These flags are tied to CLI behaviour that can change (the docs say bare mode may become the default for `-p`). `test/fixtures/claude-stream.jsonl` is real output to compare against when upgrading.
