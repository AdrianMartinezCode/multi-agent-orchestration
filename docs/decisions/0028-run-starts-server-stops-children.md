# 0028. `run` starts the server on a free port; shutdown stops `claude` children

- Status: accepted
- Date: 2026-12-01

## Context

Claude Code turns call `/gate` (the PreToolUse hook) and `/mcp` (agentbus) on our server (ADR 0021, 0023). `serve` already runs the server, but `pnpm cli run` did not, so a Claude message under `run` had nowhere to send its tool calls. The E4 plan left two options: start the server in `run` too, or fail Claude messages under `run` with "use serve".

While running the manual checklist, Ctrl-C on `serve` mid-turn left the `claude` child running: it ignores the SIGINT sent to the process group. The orphan could not do harm (its hooks fail closed with the server gone, and after a restart its token is unknown), but it kept working, used the subscription and raced the replayed turn in the same worktree.

## Decision

- `serve` and `run` build the same stack (`src/cli/stack.ts`): the server, one `EventBus`, one `TurnRegistry`, and a `Dispatcher` with the native and Claude Code runners. `run` listens on a port the OS reports free (`freePort()`, then the app is built with that port for its Host check) and prints no page URL; its token is never shown.
- The CLI entry point handles SIGINT and SIGTERM: it sends SIGTERM to every `claude` child still running (`stopAllProcesses()`), then exits. The interrupted message is replayed on the next start, as before (ADR 0014).

## Consequences

- One wiring for both commands; a test drives it end to end with the fake CLI.
- `run` always opens a local port, even with no Claude agents. It is bound to 127.0.0.1 and token protected like `serve`.
- `freePort()` has a small window between picking the port and listening; another process taking it makes `run` fail at start, not mid-turn.
- Files a killed run already wrote stay in the worktree; the replay resumes the same Claude session, which sees its earlier work. Nothing is committed to the queue twice.
