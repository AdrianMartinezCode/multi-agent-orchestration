# 0015. CLI: `parseArgs`, final answers in `turns`, plain log lines

- Status: accepted
- Date: 2026-12-01

## Context

Iteration 1 is driven from a terminal: a human sends a message, runs the agents and reads what happened. The E6 plan left one open question: how planner's final answer reaches the human, since `can_message` only names agents.

## Decision

- **No CLI framework.** `node:util` `parseArgs` with three commands (`send`, `run`, `log`) and global `--db` (default `data/agents.db`) and `--agents` (default `agents/`). `src/cli.ts` loads `.env` and calls `main(argv, io)`, which returns an exit code (0 ok, 1 error, 2 usage) so tests drive it without a subprocess.
- **Final answers stay in `turns`.** Planner answers the human by ending its turn with text; `log` shows it as `planner = output "..."`. No `send_message(to: "human")` until the UI arrives in iteration 2.
- **Threads** get a short id `t-xxxxxxxx` when `send` has no `--thread`.
- **`log` is one plain line per event**, oldest first: messages (`from → to "body"`, with `[queued]`, `[claimed]` or `[failed: reason]` when not done), denied actions (`planner ✗ writer   denied by can_message`), memory notes (`planner + memory "note"`) and non-empty turn output. Allowed sends are not repeated: the message line already shows them. Bodies are flattened to one line and cut at 70 characters.
- **`run`** calls `store.recover()` first, loads the agent list once, then runs until idle with `--once` or polls every second. There is no SIGINT handler: Ctrl-C kills the process, and the interrupted turn is replayed on the next `run` (ADR 0014). New agent folders need a restart of `run`; edits to existing ones do not.
- **Sample agents** `planner` (`can_message: [writer]`) and `writer` (`can_message: [planner]`) use the `default` model alias. Their `memory/MEMORY.md` files start empty and are committed, so notes agents write show up in `git status`.

## Consequences

- The human reads answers with `log`, not as a reply; acceptable for a CLI-only iteration.
- A missing API key fails each message after its attempts (`[failed: OPENROUTER_API_KEY is not set ...]`) instead of stopping `run` up front. Visible in `log`, and simple.
- Memory written during manual runs lands in the repo. Revisit if it gets noisy (e.g. ignore `agents/*/memory/` or keep sample agents elsewhere).
