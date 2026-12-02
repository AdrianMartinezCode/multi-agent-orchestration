# E4. Checklist and close

Status: built (human check pending)
Depends on: E0–E3
Read first: [README checklist](README.md#iteration-checklist)

## Goal

The iteration is checked by hand with real Claude Code and closed.

## Scope

- Manual checklist items 2–6 with `pnpm cli serve`, with notes in As built.
- Iteration close: the iteration README status, CLAUDE.md status, and a new architecture row 8.

## Acceptance

- [ ] Manual: README checklist items 2–6, with notes in As built.

## ADRs to write

- None expected.

## As built

Run on 2026-12-02 with `pnpm cli serve` on a scratch database (removed after), Claude Code as `coder`.

| Item | Result |
| --- | --- |
| 1. `pnpm check` | Passes (408 tests). |
| 2. Live metrics of a running Claude turn | API checked: `GET /api/agents/coder` `live` updated every 2 s while coder read three files (context 19.7k → 20.5k, memory 216 → 237 MB, CPU 0.68 → 1.19 s), and was empty once the turn finished. The card and "Running now" views are covered by component tests; **the human's look in the browser is pending.** The first turn after a server start shows tokens without the window until a result line gives it. |
| 3. Finished turn metrics | API checked: the stored turn had context 19.9k / 1M, tokens, cost ($0.037), duration and peak memory (224 MB). The details panel view is covered by tests; **browser check pending.** |
| 4. Claude agent asks with options | Checked end to end: asked to "ask me something interactively with some options", coder called `mcp__agentbus__ask_human` with six languages and ended its turn; answering "Python" (`POST /api/questions/<id>`) woke it in the same thread and it wrote `hello.py`. The "Needs you" card and the card's "needs you" are covered by App tests; **browser check pending.** |
| 5. Native agent and CLI | CLI covered by tests (`questions`, `answer`). A live native run was not possible: OpenRouter answered `503 Provider returned error` and no Ollama was running. The native path (tool, commit, answer, wake-up) is covered by tests. **Pending a working provider.** |
| 6. "Approve" grants nothing | By design and tests: answers are messages; the gate and approvals are unchanged, and the tool description and both prompts say so. |

What the human should look at, with `pnpm build:web && pnpm cli serve`:

- A Claude agent's card while it runs: the context meter and the `ctx · MB · s CPU` line; two threads at once give two lines.
- Agent details: "Running now" during a turn, and each past turn's summary line and metrics table.
- Ask an agent to "ask me something with options": the question under "Needs you" with option buttons and "Other…", the card says "needs you", one click answers and the agent goes on in the thread.
