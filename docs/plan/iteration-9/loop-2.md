# Loop 2: live states, grouped tool calls, the thread starter

Status: done (2026-12-02). Built in `iter9/loop-2`; [ADR 0061](../../decisions/0061-live-sandbox-grouped-tools.md).

Input: [loop 1's findings](loop-1.md#findings-for-loop-2) and new screenshots of a running turn.

## Design critique (design-critique)

Loop 1 could not show a running turn: the seeded demo has nothing queued. A live run with a scripted stand-in for `claude` (below) showed:
- **The thinking row works.** It shows the agent, "is thinking…" and live metrics (context, memory, CPU). The rail marks the thread "running" and the roster says "thinking". Stop sits in the header.
- **Tool rows drown the chat.** One four-call turn made four rows plus a subagent row; a real turn makes dozens.
- **An ask read as a failure.** "coder ? Bash needs approval by …" was red, in the same color as a denial, though nothing failed: the action waits for the human.
- **The flow panel is mostly empty** when no row is selected.
- **The Agents view says nothing about activity.** Cards show configuration only, and most of the screen is empty.
- **The rail dropped the thread starter** (R20).

## Accessibility (accessibility-review)

- The tool group is a native `<details>`/`<summary>`, so it opens with the keyboard and announces its state. A group with an ask or a denial starts open, so nothing that needs the human is hidden.
- An ask uses the warning color with words ("waiting for your approval"), never color alone. A denial keeps ✗ and the word "denied".
- Recent threads on agent cards are buttons in a named list ("planner's recent threads").

## Copy (ux-copy)

| Before | After |
| --- | --- |
| `coder ? Bash git push needs approval by risky_in_tainted_thread` | `coder asks to run Bash git push, waiting for your approval (risky_in_tainted_thread)` |
| `planner ✗ coder  denied by can_message` | `planner ✗ message coder, denied by can_message` |
| (four tool rows) | `coder used 4 tools · latest: ✓ Bash git status` |
| (nothing) | `t9 · from webhook` in the rail |
| (nothing) | `Last active 2 min ago · 2 threads` on agent cards |

## Tasks

1. `serve --claude-bin` and `--worktrees`, `scripts/demo-claude.mjs` and `pnpm sandbox:live`, so live states can be seen without a model.
2. Group a turn's consecutive tool calls into one row that expands.
3. Asks read as waiting, not as failures.
4. The rail says who started a thread when it was not the human.
5. The flow panel shows the thread's metrics when nothing is selected.
6. Agent cards show when the agent was last active and its recent threads, which open the thread.

## Verification

Screenshots of `pnpm sandbox:live` at 1280×720, 1000×700 and 860×700 in light mode, plus dark mode (`prefers-color-scheme: dark` emulated). A message to coder ran a real turn through the gate with the scripted stand-in: screenshots were taken mid-turn and after it finished. Fixes made inside the loop after looking at them:
- the demo binary was spawned by a relative path from the worktree (now resolved) and was not executable;
- the group summary wrapped onto two lines (now one line, ellipsised);
- long thread titles on agent cards stretched the card past its column (grid columns now `minmax(0, 1fr)`).

### Requirement check (changed since loop 1)

| R | Status | Where checked |
| --- | --- | --- |
| R7, R19 | ✅ | thinking row with live metrics; Coder card with live metrics and "1 running" |
| R10, R27 | ✅ | Stop shown in the header during the live turn, gone after |
| R12 | ✅ tests, ⚠️ not seen | the error above the composer still has no live trigger |
| R20 | ✅ | `t9 · from webhook` (tests); human-started threads show the id only |
| R24 | ✅ | grouped tool rows; asks in the warning color; denials in red |
| R35 | ✅ | dark mode seen: chat, group, ask, flow panel |

### Findings for loop 3

| # | Finding | Severity |
| --- | --- | --- |
| 1 | With the metrics shown in the flow panel, the header's Metrics button repeats them on wide screens. | 🟢 Minor |
| 2 | The composer's error (R12) has never been seen in a browser. | 🟢 Minor |
| 3 | The live turn's tool group and its thinking row are separate rows; the group could sit inside the thinking row while the turn runs. | 🟢 Minor |

No critical or moderate findings remain.
