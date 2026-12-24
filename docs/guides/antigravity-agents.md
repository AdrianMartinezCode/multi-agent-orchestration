# Antigravity agents

An agent with `runner: antigravity-cli` runs Google's `agy` CLI instead of a catalog model. Each message it gets runs one headless `agy` turn in its own git worktree, and every tool call it makes passes the same gate as any other agent ([ADR 0181](../decisions/0181-antigravity-cli-runner.md)). No agent in `agents/` uses it.

The runner has only been tested against a fake `agy`. Read [What is not verified](#what-is-not-verified) before you rely on it.

## Requirements

- `agy` installed, on the PATH and signed in. The agents run on your own account; the server never reads its credentials.
- A git repo to work in.
- No global `~/.gemini/config/hooks.json`, and no `.agents/hooks.json`, `.agents/plugins/` or `.agents/mcp_config.json` in the repo. The turn refuses to start and names the file.
- A global `~/.gemini/GEMINI.md`, if you have one, **is loaded into these agents**.

## A sample agent

`agents/agy-helper/agent.md` (it also needs a `SOUL.md`, see [Adding an agent](adding-an-agent.md)):

```markdown
---
runner: antigravity-cli
model: gemini-3-pro        # one model slug that your agy offers; this one is an example
workspace: .
kind: instantiated
description: Makes small code changes and reports what it ran. Use for a single, clear edit.
accepts_tasks_from: [human]
bash: [ls, git status, git diff, pnpm test]
effort: medium
---

You make one small change, run the tests and report the result.
```

| Field | Meaning |
| --- | --- |
| `model` | Required: one model, no chain. |
| `workspace`, `workspaces` | One is required, as for [Claude Code agents](claude-code-agents.md#worktrees). |
| `bash`, `web` | As for Claude Code agents. |
| `effort` | `low`, `medium`, `high`, `xhigh` or `max`. |
| `max_budget_usd`, `subagents`, `skills`, `capabilities`, `fallback_model`, `tags` | Load errors, as is effort `none`. |

## How a turn works

The server writes `hooks.json` and `mcp_config.json` to `data/antigravity/<worktree>/` and checks that the hook denies a test call. Then it starts `agy`. The agentbus tools reach the agent as the MCP server `bus_turn`. `agy` has no system prompt flag, so the instructions go at the start of the first message, and again when they change.

The turn is stopped for good (no retry, nothing committed, held messages dropped) when a tool step has no allow decision from the gate, or when the run files change. A missing `agy`, a signed-out account, an unknown model or an exhausted quota also fails at once. A turn times out after 15 minutes.

**No cost is reported.** Turns store tokens only, and a task budget cannot stop an agy agent's own turns.

## What the gate denies

Besides what it denies any agent:

- `agy` tools and arguments the server does not know, its own `send_message`, browser, knowledge, scheduling and subagent tools, and every MCP server but `bus_turn`.
- Reading, editing or naming `.env*`, `.gemini/` or `.agents/`; commands with unquoted `{`, `$'` or `$"`.
- Searches rooted outside the worktree, and paths that go through a symlink.

For **every** agent, the run files under `data/antigravity` are closed too: a command with `..` before `antigravity`, or with a glob or braces that could expand to `data/antigravity` (`*/*`, `{a,b}/{c,d}`), is denied.

## Accepted risk and open gaps

- If the hook dies, **one write inside the worktree or under `/tmp` may land** before the runner stops the turn. The runner does not commit it, and shell commands stay blocked.
- A command or search can read the run files without naming them (`grep -r Bearer ../..`, or the Grep tool on the data folder). They hold the current turn token.
- Command paths are resolved from the turn workdir, not from a subfolder the command starts in.
- Command words are not followed through symlinks.

## What is not verified

Tested only against a fake `agy`:

- the `hooks.json` format, taken from the agy online docs;
- what a signed-out account and an exhausted quota print;
- the usage field names;
- the stream shape of MCP steps;
- whether a denied call shows a stream step. If it does, every denial stops the turn.

The page badge and the `pnpm cli models` label are not built yet. What was probed on the real CLI is in the [research notes](../research/antigravity-cli/README.md).
