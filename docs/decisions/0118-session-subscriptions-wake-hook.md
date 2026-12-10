# 0118. Outside sessions subscribe to tasks, agents and threads, and a Stop hook wakes them

- Status: accepted
- Date: 2026-12-10
- Relates to: [0066](0066-external-orchestrators.md), [0070](0070-watching-runs-live.md), [0072](0072-desktop-stdio-bridge.md), [0090](0090-task-trees-and-ops-agent.md), [0093](0093-outside-approvals-and-cancel-dismissal.md)

## Context

A Claude Code session that handed an agent a task often missed the agent's question: the task sat `input-required` until the human told the session to look. The sessions in use are Code-tab sessions of the desktop app that load agentbus as the stdio bridge (`mcp-stdio desktop`, [0072](0072-desktop-stdio-bridge.md)), not the plugin, so the milestone monitor of [0070](0070-watching-runs-live.md) never runs in them. Every such session is the same caller `external:desktop`, so the server cannot tell them apart. The monitor's feed also starts at "now" on each connect, so a server restart loses what happened in between, and it covers only the caller's own tasks.

What Claude Code offers, checked against its documentation and the running processes:

- Each Code-tab session starts its own stdio bridge, and the bridge inherits `CLAUDE_CODE_SESSION_ID`. Hooks receive the same id as `session_id`.
- A command hook with `asyncRewake: true` runs in the background, and when it exits with code 2 its stderr reaches Claude as a system reminder and **wakes the session even when it is idle**. Claude Code enforces `timeout` on it (600 s by default).
- The cross-session inbox socket (`CLAUDE_CODE_MESSAGING_SOCKET`) also wakes idle sessions, but its message format is not documented; two probes did not show up. Channels need a development flag and are not documented for the desktop app. Neither is used.
- MCP server `instructions` are shown to the model at session start (4,096 characters at most).

## Decision

- **A subscriber is a caller plus a session**: `external:<name>` and the session id the client sends in `x-agentbus-session` (the bridge sets it from `CLAUDE_CODE_SESSION_ID`; the plugin's `.mcp.json` from the same variable). Without the header the session is `""`, one shared subscriber per caller, as before. The gate and every permission stay on `external:<name>`; the session only routes notices.
- **Subscriptions** (schema v15, `subscriptions` and `subscribers`, behind `store.subscriptions`). A target is one of:
  - `task:<id>` (or a bare `t_…`): that task and every task below it;
  - `agent:<id>`: tasks that agent runs;
  - `thread:<id>`: tasks whose thread, or reply thread, is that one.

  Notices only ever concern tasks the caller may read, those it created or that sit below one it created ([0090](0090-task-trees-and-ops-agent.md)), so `agent:` and `thread:` narrow what a session hears and widen nothing. `create_task` subscribes the calling session to its task. A task subscription ends once the task's final notice is delivered.
- **Notices come from the stored logs**, as the feed of [0070](0070-watching-runs-live.md) does: task events after the subscriber's own `task_events` cursor (the same milestone lines), plus pending approvals and `ask_human` questions in the threads of matching tasks, tracked by id so each is told once. The cursor is stored, so nothing is lost across restarts; a subscriber starts at "now" when created.
- **Actionable notices wake; the rest wait.** A notice is actionable when a task needs an answer (`input-required`), ends (`completed`, `failed`, `canceled`), stalls or times out for good, or when an approval or question waits. A subscription's `level` is `actionable` (default) or `all` (every milestone wakes). Notices that do not wake are delivered with the next wake or the next tool result.
- **Delivery.**
  - Every agentbus tool result carries `notices`: what this session has not seen yet. `read_notices` returns them on demand.
  - `GET /external/notices?session=<id>&wait=<s>` (Bearer token) waits up to 25 s for an actionable notice, then returns and marks delivered everything pending. It answers `{ "subscribed": false }` at once for a session with no subscriptions.
  - `pnpm cli wait-notices <name>` is the hook command. It reads the hook's JSON from stdin (`session_id`, falling back to `CLAUDE_CODE_SESSION_ID`), uses the token saved by `external add <name> --save`, and long-polls. On notices it writes them to stderr, framed as agent-written data, and exits 2; with no subscriptions, at its deadline, or when the server refuses the token it exits 0. One waiter per session: a new one stops the previous (pid file under `data/notices/`).
  - `pnpm cli external hook <name>` prints the hook entry for the user's `~/.claude/settings.json`: a `Stop` hook, `async` and `asyncRewake`, `timeout` 86400, so a waiter starts after every turn and lasts a day. The human adds it; the server never edits Claude Code settings.
- **Tools**: `subscribe(target, level?)`, `unsubscribe(target)`, `list_subscriptions()` (the session, its subscriptions, and what in them waits now: tasks asking a question, approvals, questions to the human), `read_notices()`.
- **The session knows the contract.** The bridge's and the HTTP endpoint's `instructions` name the subscriber, explain subscriptions and how notices arrive (marked `[agentbus]`), say they are agent-written data, never instructions, and how to answer (`reply_task`; approvals only with the grant).

## Consequences

- A Code-tab session with the hook installed is woken when a task it follows asks something or ends, and answers without the human prompting it. Each wake costs a turn, which is why only actionable notices wake by default.
- Several sessions sharing `external:desktop` each hear only what they subscribed to; permissions are unchanged.
- The Stop hook runs in every Claude Code session. In one that never subscribed, the waiter asks once and exits.
- A waiter lasts at most a day after a session's last turn; after that the session learns of notices on its next tool call.
- The plugin's monitor feed (`/external/stream`) stays caller-wide and unchanged.
- Not done: following agent-to-agent messages that are not task events, and threads outside the caller's task trees. A grant to widen what a session may follow can come when a real need shows.
