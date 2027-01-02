# Antigravity agents

An agent with `runner: antigravity-cli` runs Google's `agy` CLI instead of a catalog model. Each message it gets runs one headless `agy` turn in its own git worktree, and every tool call it makes passes the same gate as any other agent ([ADR 0181](../decisions/0181-antigravity-cli-runner.md)). No agent in `agentbus/agents/` uses it.

On 2026-12-24, with `agy` 1.6.4, five turns passed through this runner on the real CLI: work with a commit and a message, a resumed conversation, forbidden actions denied, a web search, and the agentbus tools. Read [What is not verified](#what-is-not-verified) before you rely on it.

## Requirements

- `agy` installed, on the PATH and signed in. The agents run on your own account and share its quota with your own use of `agy`; the server never reads its credentials. Google may use what you send to improve its products unless you turn that off in your `agy` settings.
- A git repo to work in.
- No global `~/.gemini/config/hooks.json`, and no `.agents/hooks.json`, `.agents/plugins/` or `.agents/mcp_config.json` in the repo. The turn refuses to start and names the file.
- A global `~/.gemini/GEMINI.md`, if you have one, **is loaded into these agents**.

## A sample agent

`agentbus/agents/agy-helper/agent.md` (it also needs a `SOUL.md`, see [Adding an agent](adding-an-agent.md)):

```markdown
---
runner: antigravity-cli
model: gemini-4-hydrogen   # one agy model; `agy models` lists them with their effort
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
| `effort` | `low`, `medium`, `high`, `xhigh` or `max`. `agy models` lists each model with its effort as a suffix: write `gemini-4-hydrogen` with `effort: medium`, or `gemini-4-hydrogen-medium` with no `effort:`. A suffix and a different `effort:` fail the turn. A task may set its own effort, which replaces `effort:` in the turns of its thread, so a suffix and a different task effort fail the turn too. |
| `max_budget_usd`, `subagents`, `skills`, `capabilities`, `fallback_model`, `tags` | Load errors, as is effort `none`. |

## How a turn works

For each turn the server makes a fresh private folder `agentbus-agy-<random>` (mode 0700, its files 0600) in the OS temp folder, writes `hooks.json` and `mcp_config.json` there, and checks that the hook denies a test call. Then it starts `agy` with that folder as `--add-dir`, and removes the folder when the turn ends. The agentbus tools reach the agent as the MCP server `bus_turn`. `agy` has no system prompt flag, so the instructions go at the start of the first message, and again when they change.

The turn is stopped for good (no retry, nothing committed, held messages dropped) when a tool step ran without an allow decision from the gate, or when the run files change. A call the gate denies ends in an error and the turn goes on. A missing `agy`, a signed-out account, an unknown model or an exhausted quota also fails at once. A turn times out after 15 minutes.

**No cost is reported.** A turn stores input, output and cache-read token counts, summed from its steps (`result.usage` in the stream is a running total over the whole conversation). A task budget cannot stop an agy agent's own turns.

On the page the agent's card has an `antigravity` badge, and `pnpm cli models` lists it with its model as `(antigravity-cli)`.

## What the gate denies

Besides what it denies any agent:

- `agy` tools and arguments the server does not know, its own `send_message`, browser, knowledge, scheduling and subagent tools, and every MCP server but `bus_turn`.
- Reading, editing or naming `.env`, `.env.*`, `.gemini/` or `.agents/`; commands with an unquoted `{`, `$'` or `$"`, or with a variable (`$HOME`) outside single quotes.
- Commands with `.env` or `.gemini` as a name of its own inside a word (`':(top).env'`, `sh -c 'cat .env'`). This also denies a commit message that names `.env` as its own word; `process.env` and `.envrc` are allowed.
- Searches rooted outside the worktree, and paths that go through a symlink.

For **every** agent, a path or command word containing `agentbus-agy-` is denied: that names the run folder, which holds the turn token.

**The limit of this:** agents run as the same OS user, so the rule guards against accidents and simple attempts, not against an agent allowed to run arbitrary readers over the whole disk.

## Accepted risk and open gaps

- If the hook dies, **one write inside the worktree or under `/tmp` may land** before the runner stops the turn. The runner does not commit it, and shell commands stay blocked.
- A command or search can read the run files without naming them (`grep -r Bearer` over the temp folder). They hold the current turn token.
- Command paths are resolved from the turn workdir, not from a subfolder the command starts in.
- Command words are not followed through symlinks.

## What is not verified

Tested only against a fake `agy`: what a signed-out account and an exhausted quota print.

What was probed on the real CLI is in the [research notes](../research/antigravity-cli/README.md).
