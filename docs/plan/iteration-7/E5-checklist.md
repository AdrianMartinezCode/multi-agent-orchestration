# E5. Checklist and close

Status: done (items 3 and 5 partly left to the human)
Depends on: E0–E4
Read first: [README checklist](README.md#iteration-checklist)

## Goal

The whole iteration is checked by hand with real Claude Code and closed.

## Scope

- Manual checklist items 2–6 with `pnpm cli serve`, notes in As built.
- Iteration close: iteration README status, CLAUDE.md status, architecture row 7 and the "Open questions" table answered.

## Acceptance

- [x] Manual: README checklist items 2–6, notes in As built (server side; see below for what is left).

## ADRs to write

- None expected.

## As built

### Checklist run (2026-12-01)

Two runs of `pnpm cli serve` on a scratch DB with real Claude Code. OpenRouter was still at its free daily limit, so the native `monitor` (and planner and writer) could not run. There was no browser here. For item 2, `researcher` got `effort: low` for the first run only; it was restored afterwards. The instance worktrees made by the runs were removed with `pnpm cli worktrees --prune`.

- **1:** `pnpm check` passes (360 tests).
- **2:** `ps` showed researcher's two `claude -p` processes with `--effort low`, and the details panel's frontmatter showed `effort: low`.
- **3 (server side):** coder in thread `c1` had an Explore subagent run `ls` and `git push`.
  - The log shows `✓ Agent`, `✓ Bash ls`, and `✗ Bash denied by bash_allowed "git push"`.
  - Coder's `claude` ran with `--forward-subagent-text`.
  - The details steps nest the subagent's three replies and two Bash calls under the Agent call (`subagent_allowed/1`).
  - `/api/threads/c1/graph` gives `subagents: [{ coder, Explore, turns 1, calls 2 }]`.
  - Without `subagents: true` the tool is denied by `subagent_allowed` (E1 tests and the real E1 run).
  - Still for the human: seeing the nested steps, the dashed node and the transcript line in the browser.
- **4:** researcher questions in threads `r1` and `r2`, sent at the same moment.
  - Two researcher `claude` processes ran at once, both `ls` calls were gated in the same second, and the turns committed 0.09 s apart.
  - They ran in `researcher@r1` and `researcher@r2`, on branches `agent/researcher@r1` and `@r2`, as listed in the agent's details.
- **5 (partly):**
  - The static rule held with the static Claude agent `coder` instead. `c1` (the subagent task) and `c2` (`git status`) arrived together. `c2`'s first tool call came after `c1` committed (14:48:54.6 → 14:48:56), while both researcher turns ran in parallel with `c1`.
  - The `monitor` agent and its schedule were not run: native models answered 429.
  - To check this item, set the `heartbeat` schedule to `every: "1m"` in `config/events.json`, send `monitor` a message, and watch the card. It never shows `thinking · 2`, and its schedule messages wait in the queue.
- **6:** `serve --parallel 1` printed "up to 1 turn(s) at once". Two researcher questions in `s1` and `s2` ran one after the other (second `ls` after the first output), and `running` never went above 1.

### Iteration close

- The iteration README status is built, with items 1, 2, 4 and 6 ticked; 3 and 5 wait for the human.
- architecture.md: row 7 is built, the open-questions table now gives iteration 7's answers, and the leases note points to ADR 0050.
- CLAUDE.md status updated.
