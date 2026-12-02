# 0061. A live sandbox with a scripted Claude, and grouped tool calls

- Status: accepted
- Date: 2026-12-02

## Context

Loop 1 of iteration 9 ([0060](0060-thread-centred-page.md)) could not check the page's live states (a running turn, live metrics, Stop) in a browser: the seeded demo leaves nothing queued, and a real Claude turn costs money and is not repeatable. The live screenshots of loop 2 then showed that one row per tool call drowns the chat, and that an action waiting for approval looked like a failure.

## Decision

- **`serve --claude-bin <path>` and `--worktrees <dir>`.** These dev flags run Claude agents with another binary and put their worktrees elsewhere, so a demo never touches `data/worktrees`. The binary's path is resolved to an absolute one, because the runner spawns it from the worktree.
- **`scripts/demo-claude.mjs`** sets a slow script (about 12 s: Read, a subagent with Grep, Bash, a reply) and runs the fake CLI the runner tests already use. Turns go through the real runner, gate hook and metrics.
- **`pnpm sandbox:live`** is `sandbox:demo` plus those flags. The seed's `--workspace <dir>` makes the agents' workspace a git repo with one commit.
- **Tool calls are grouped.** Consecutive tool rows of one turn (same agent, same message) become one `<details>` row: "coder used 4 tools", the latest call, and counts of asks and denials. A group with an ask or a denial starts open. A single call stays a plain row.
- **An ask is not a failure.** It reads "asks to run …, waiting for your approval (rule)" in the warning color; a denial keeps ✗ and red.
- **The flow panel shows the thread's metrics** when no row is selected. Agent cards show when the agent was last active and up to three recent threads, which open the thread. The rail names a thread's starter when it was not the human.

## Consequences

- The page's live states can be checked in a browser at no cost and the same way every time; the scripted turn does not call a model, so its text and numbers are fixed.
- The dev flags are on the normal `serve` command. They change only which binary runs and where worktrees go, not the gate.
- Grouping hides tool calls behind a click; asks and denials stay visible because their groups start open.
