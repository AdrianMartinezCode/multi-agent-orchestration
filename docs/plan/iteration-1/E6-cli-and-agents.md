# E6. CLI and sample agents

Status: done
Depends on: E5
Read first: [architecture.md § Iteration 1](../../architecture.md#iteration-1-two-agents-a-durable-queue-a-cli), ADR [0005](../../decisions/0005-local-only.md), [0007](../../decisions/0007-iterative-delivery.md)

## Goal

A CLI a human uses to drive the system, plus the two sample agents, and a manual run through the whole iteration checklist with a real model.

## Scope

- `src/cli.ts` (argument parsing with `node:util` `parseArgs`; no CLI framework):
  - `send <agent> "<body>" [--thread <id>]` → enqueues `from: "human"`, prints the message id. New thread id if none given. Unknown agent → error.
  - `run [--once]` → calls `store.recover()` first, then `runUntilIdle()` with `--once`, or polls (e.g. every 1 s) until Ctrl-C without it. Prints one line per turn.
  - `log [--thread <id>] [--limit <n>]` → time-ordered messages and gate decisions, e.g.
    ```
    10:02:01  human   → planner  "Write a haiku about queues"
    10:02:04  planner → writer   "Draft a haiku about ..."
    10:02:09  writer  → planner  "Messages wait in line ..."
    10:02:11  planner ✗ writer   denied by can_message
    ```
- Global options: `--db <path>` (default `data/agents.db`), `--agents <dir>` (default `agents/`). Load `.env` (Node's `--env-file` or `process.loadEnvFile`).
- `agents/planner/agent.md`: `can_message: [writer]`; delegates drafting to writer, then replies to human with the result by ending the turn with text.
- `agents/writer/agent.md`: `can_message: [planner]`; writes what planner asks and sends it back.
- `memory/MEMORY.md` placeholders for both.
- Short "Quick start" section in a root `README.md`.

## Acceptance (manual, with a real model; record results in the PR description)

- [x] `pnpm cli send planner "..."` prints a message id (checklist 2).
- [x] `pnpm cli run --once` runs planner → writer → planner and exits (checklist 3).
- [x] `pnpm cli log` shows the chain (checklist 4).
- [x] Edit writer's prompt (e.g. "answer in Spanish"), send again, reply changes with no restart (checklist 5).
- [x] Remove `writer` from planner's `can_message` → `log` shows `denied by can_message` (checklist 6).
- [x] Kill `run` mid-turn (Ctrl-C during model call), run again → `log` shows no lost or duplicated messages (checklist 7).
- [x] `test/cli.test.ts`: `send` + `log` against a temp DB (no model).
- [x] All checklist boxes in `architecture.md` ticked.

## Open question

What does planner do with its final answer for the human? Options: (a) its final turn text is stored in `turns` and shown by `log`; (b) allow `send_message(to: "human")`. Recommendation: (a) for iteration 1; replies to humans arrive with the UI in iteration 2.

## ADRs to write

- CLI shape, final answers, log format. → [ADR 0015](../../decisions/0015-cli-and-log-format.md)

## As built

- Files: `src/cli.ts` (loads `.env`, calls `main`), `src/cli/main.ts` (`parseArgs`, dispatch, exit codes), `src/cli/commands.ts` (`send`, `run`, `log`), `src/cli/format.ts` (log and turn lines).
- Open question resolved: (a). Final turn text is stored in `turns` and `log` prints it as `planner = output "..."`.
- `log` also prints memory notes (`+ memory`) and non-done message states (`[queued]`, `[failed: ...]`).
- Without `OPENROUTER_API_KEY`, each turn is released with that error and the message ends `failed` after 3 attempts.
- Manual run on 2026-12-01 with `nvidia/nemotron-3-ultra-550b-a55b:free` (ADR 0016), agents copied to a temp dir so the repo stayed clean:
  - send → run --once → planner → writer → planner, `idle after 3 turn(s)`, `log` shows the chain and `Final: ...`.
  - Writer prompt + "Always answer in Spanish." → next haiku in Spanish, no restart.
  - `can_message: []` on planner → `planner ✗ writer   denied by can_message`.
  - `kill -9` 4 s into `run --once` → message left `[claimed]`; next run printed `recovered 1 unfinished message(s)`, finished the chain; 3 messages, all `done`, trigger `attempts: 2`, no duplicates.
- Found in the run: planner once wrote `[to writer] ...` as text instead of calling the tool. The runtime prompt section now says those prefixes send nothing.

## Out of scope

HTTP server, UI, token, colours/TUI beyond plain text.
