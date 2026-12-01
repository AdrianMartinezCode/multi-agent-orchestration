# Iteration 7 plan: agent kinds, instances, effort and Claude subagents

Status: built (2026-12-01). Checklist run in [E5](E5-checklist.md#as-built); items 3 (the page) and 5 (the native monitor) wait for the human's browser and OpenRouter quota.

Scope comes from [architecture.md § Iterations 2 to 7](../../architecture.md#iterations-2-to-7) (row 7) and the open questions in [§ Conversations and instances](../../architecture.md#conversations-and-instances), with the vocabulary of [ADR 0040](../../decisions/0040-subconversations-and-agent-kinds.md). Test: **a static monitor woken by a schedule and two researcher instances in different threads run side by side; a Claude subagent's tool calls pass the gate and show on the page.**

Today one dispatcher runs one turn at a time across all agents (ADR 0036). So every agent has exactly one instance, effort is never set for Claude agents, and Claude's subagent tool falls to `default_deny/0`. This iteration answers the four questions the human raised before iteration 6.

## What changes from the architecture

| Question (architecture) | This plan |
| --- | --- |
| How is effort set for a Claude agent? | `effort:` in `agent.md`, passed as `--effort` (E0). |
| Can a Claude agent spawn subagents, and can the page show them? | Yes, when `subagents: true`: gated like any tool, stored as steps with their parent, shown on the page (E1, E2). |
| Static and instantiated agents | `kind: static \| instantiated` in `agent.md` (E3). |
| Which instance gets a message? | An instance is one agent working in one thread. A static agent runs one turn at a time; an instantiated agent runs one turn at a time per thread, and different threads run in parallel (E3, E4). |

## Epics

| # | Epic | Owns | Depends on |
| --- | --- | --- | --- |
| E0 | [Effort for Claude agents](E0-effort.md) | `effort:` frontmatter, `--effort`, shown in details | none |
| E1 | [Claude subagents through the gate](E1-subagents.md) | probe, `subagents:` frontmatter and fact, `subagent_allowed/1`, taint, stream parser keeps subagent lines, steps with a parent | none |
| E2 | [Subagents on the page](E2-subagents-page.md) | subagent steps nested in details, a transcript line, subagent nodes in the conversation tree | E1 |
| E3 | [Agent kinds and parallel turns](E3-parallel.md) | `kind:` frontmatter and fact, a dispatcher with N workers and a per-instance claim rule, `--parallel`, running counts on the cards | none |
| E4 | [Claude instances](E4-claude-instances.md) | a worktree per thread for instantiated Claude agents, cleanup, instances in details | E3 |
| E5 | [Checklist and close](E5-checklist.md) | manual checklist, iteration close | all |

```
E0
E1 ── E2 ──────────┐
E3 ── E4 ──────────┴── E5
```

E0, E1 and E3 are independent. If the iteration runs long, E3 and E4 (parallel turns) can move on their own, since they change the most.

## Iteration checklist

1. [x] `pnpm check` passes: frontmatter cases for `effort`, `subagents` and `kind`; gate cases for the subagent tool (allowed, denied, asks in a tainted thread); a dispatcher test where two instances run at once and a static agent never does.
2. [x] A Claude agent with `effort: low` runs with `--effort low` (visible in its details and in the recorded arguments).
3. [ ] A Claude agent with `subagents: true` uses a subagent: its tool calls go through the gate (a denied Bash inside the subagent shows `denied by bash_allowed`), and the page shows the subagent under the agent with its steps. Without `subagents: true` the subagent tool is denied by `subagent_allowed`.
4. [x] Two messages to `researcher` (instantiated) in two threads run at the same time: both cards and the log show overlapping turns; each runs in its own worktree.
5. [ ] A static `monitor` agent woken every minute by a schedule never runs two turns at once, even when a human message and a schedule message arrive together.
6. [x] `run --parallel 1` behaves exactly as before (one turn at a time).

| Checklist item | Proven by |
| --- | --- |
| 1 | every epic's tests |
| 2 | E0 tests; manual in E5 |
| 3 | E1, E2 tests; manual in E5 (real Claude Code) |
| 4, 6 | E3, E4 tests; manual in E5 |
| 5 | E3 tests; manual in E5 |

## Cross-cutting decisions made in this plan

Each needs an ADR in the epic that first implements it.

1. **Effort is frontmatter, Claude only.** `effort: low | medium | high | xhigh | max` in `agent.md`, checked on load, passed to `claude` as `--effort`. Unset means the CLI default. Native agents ignore it for now: free OpenRouter models have no common effort setting. (ADR in E0.)
2. **Subagents are opt-in and gated.** `subagents: true` in `agent.md` gives the fact `subagents(Agent)`; `subagent_allowed/1` allows Claude's subagent tool for those agents and denies it for the rest. In a tainted thread it asks, like Bash and edits (ADR 0039). A subagent's own tool calls must reach the same `PreToolUse` hook under the parent's turn token, so the same rules and worktree apply. E1 starts with a probe to confirm this; if they do not, subagents stay denied and the ADR says why. (ADR in E1.)
3. **Subagent activity is part of the parent's turn.** Stream lines with a `parent_tool_use_id` are kept, not dropped. Their replies and tool calls are stored as steps with `parent` (the subagent tool call's id) and sent as live events with the same field. A subagent is not an agent: it has no folder, no messages and no queue. (ADR in E1.)
4. **An instance is (agent, thread).** `kind: static` (the default, today's behaviour): at most one turn of the agent at a time, across all threads. `kind: instantiated`: at most one turn per (agent, thread), and turns in different threads may run at once. Messages are still addressed to the agent; the thread picks the instance. So a reply in a thread always reaches the instance already working there, and a new thread starts a new one. Addressing a specific instance from another thread (`agent#instance`) is deferred. (ADR in E3.)
5. **Parallel turns in one process.** The dispatcher runs up to N turns at once (`run`/`serve --parallel N`, default 4). Claiming stays one transaction that skips messages whose instance is busy. It is still one process owning the queue, and `recover()` still returns every claim on start, so lease renewal stays deferred (ADR 0036 revisited, not superseded). The rules engine, SQLite connection and turn registry are shared; each is used synchronously between awaits. (ADR in E3.)
6. **Instantiated Claude agents get a worktree per thread.** `data/worktrees/<agent>/<thread>` on branch `agent/<agent>/<thread>`, created on first use, kept until the human removes it (`pnpm cli worktrees --prune` removes those of threads with nothing queued or claimed and no commits ahead of the workspace). Static Claude agents keep their single worktree (ADR 0024). (ADR in E4.)

## Things to verify in E1

A short probe against the real CLI before building; answers go in E1's ADR.

- The subagent tool's name in the current CLI (`Agent`, earlier `Task`) and its input (`subagent_type`, `prompt`).
- Whether `PreToolUse` HTTP hooks fire for tool calls made inside a subagent, with the same headers (turn token), and whether `--setting-sources ""` and `--strict-mcp-config` still apply there.
- Whether built-in subagent types (for example `Explore`) appear with no settings files, and whether `--agents` is needed to define one.
- How subagent stream lines look (`parent_tool_use_id`, text, tool use, result), and whether `--forward-subagent-text` is needed to see their text.

## Working rules

Same as [iteration 1](../iteration-1/README.md#working-rules-for-every-epic): branch per epic from `main`, read the listed docs first, build only the scope, `pnpm check` before each commit, small commits (code, then ADR and docs), PR against `main`, tick acceptance boxes and add "As built" notes when done.

## Out of scope

Addressing a specific instance across threads (`agent#instance`), instance pools or limits per agent, more than one process or machine (and so lease renewal), long-running agent processes that never end a turn (static agents are woken by events, as the human chose), effort for native agents, custom subagent definitions per agent folder, subagents for native agents.
