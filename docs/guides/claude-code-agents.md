# Claude Code agents

An agent with `runner: claude-cli` or `runner: claude-sdk` runs Claude Code instead of a catalog model. Each message it gets runs one headless Claude Code turn in its own git worktree, and every tool call it makes (Bash, edits, web, subagents) passes the same gate as any other agent ([ADR 0008](../decisions/0008-claude-code-headless.md), [ADR 0021](../decisions/0021-gate-hook-turn-tokens.md)). A denied call shows as `denied by bash_allowed` (and so on) in `log` and on the page.

Two runner kinds exist ([ADR 0081](../decisions/0081-runner-registry.md); the older `route: claude-code` plus `runner: cli | sdk` still loads):

| `runner:` | How it runs | Gate |
| --- | --- | --- |
| `claude-cli` | `claude -p`, resumed per thread | An HTTP `PreToolUse` hook calling the server |
| `claude-sdk` | The Claude Agent SDK `query()` in-process ([ADR 0068](../decisions/0068-agent-sdk-runner.md)) | An in-process `PreToolUse` callback; `maxBudgetUsd` from the task |

Every agent in `agents/` uses the SDK runner.

## Requirements

- Claude Code installed and logged in (`claude` on the PATH). These agents run on your Claude subscription, not on OpenRouter.
- A git repo to work in. The agents in `agents/` default to this repo (`workspace: .`), and a task may name any git repo under your home folder (`workspaces: ["~"]`, [ADR 0073](../decisions/0073-task-workspace.md)).

Then hand one a job:

```sh
pnpm cli serve
pnpm cli send debugger "pnpm test fails in test/store.test.ts; find out why"
```

`run` works too: it starts the same server on a free port so Claude can reach the gate.

## Worktrees

The agent never edits your checkout. The runner creates a worktree on first use and the agent's edit tools work only inside it:

| Agent kind | Worktree | Branch |
| --- | --- | --- |
| `static` | `data/worktrees/<agent>` | `agent/<agent>` |
| `instantiated` | `data/worktrees/<agent>@<thread>` | `agent/<agent>@<thread>` |
| A task with a `workspace` | one worktree per task in that repo ([ADR 0073](../decisions/0073-task-workspace.md)) | |

Review or merge those branches yourself. `pnpm cli worktrees` lists them; `pnpm cli worktrees --prune` removes the idle ones with no changes and no commits.

## Frontmatter

| Field | Meaning |
| --- | --- |
| `workspace` | The repo to work in. Required unless `workspaces` is set. |
| `workspaces` | Repos a task may name with `create_task(…, workspace)`. |
| `runner` | `claude-cli` or `claude-sdk`. Keys for native agents (`tags`) are an error here. |
| `bash` | Allowed command prefixes. Chained or piped commands are denied. |
| `model` | Optional Claude model: an alias (`opus`, `sonnet`, `haiku`, `fable`) or a full id. See [Models](#models). |
| `fallback_model` | Optional: a model or a list, tried in order when `model` is overloaded or unavailable ([ADR 0177](../decisions/0177-claude-5-6-and-fallback-models.md)). |
| `effort` | Optional: `low`, `medium`, `high`, `xhigh` or `max` ([ADR 0047](../decisions/0047-claude-effort.md)). Unset uses Claude Code's default, `medium` on Opus 5.6 and Sonnet 5.6. |
| `subagents` | `true` allows Claude's own subagent tool; a list of names loads the agent's subagents from `agents/<agent>/subagents/*.md` and allows only those (SDK runner only, [ADR 0069](../decisions/0069-agent-owned-subagents-researcher.md)). A subagent's tool calls pass the same gate. |
| `web` | `true` allows WebSearch and WebFetch. |
| `max_budget_usd`, `max_concurrent_tasks` | Limits for task runs ([ADR 0067](../decisions/0067-delegation-guards.md)). |

[Adding an agent](adding-an-agent.md) lists every field with the gate fact it becomes.

## Models

An alias means whatever the `claude` binary says it does. With the pinned SDK (0.3.357):

| Alias | Model |
| --- | --- |
| `opus` | `claude-opus-5-6` |
| `sonnet` | `claude-sonnet-5-6` |
| `haiku` | `claude-haiku-5-5` |
| `fable` | `claude-fable-5-2` |

- `claude-sdk` agents use the binary bundled with `@anthropic-ai/claude-agent-sdk`, so updating that package moves the aliases. `claude-cli` agents use the installed `claude`, which `claude update` moves.
- To stay on one model, name its full id, for example `model: claude-opus-5-5`. Opus 5.6 needs 30-day data retention, so an account under zero data retention needs this.
- Each turn's metrics show the model that answered. When a model refuses a request and no other takes over, the turn fails with the reason and is not retried.

## The researcher

`agents/researcher` is a standalone web researcher run by the server, with two subagents of its own: `research-worker` (searches and reads) and `citation-checker` (checks the cited report). It takes tasks from other agents and from outside Claude sessions, under a $3 cap per task and two runs at once. See [Tasks and outside sessions](tasks-and-orchestrators.md).
