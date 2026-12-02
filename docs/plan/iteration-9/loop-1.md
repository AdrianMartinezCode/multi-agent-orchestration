# Loop 1: baseline critique and the new layout

Status: done (2026-12-02). Built in `iter9/loop-1`; [ADR 0060](../../decisions/0060-thread-centred-page.md).

Input: screenshots of the page before the rework, on the seeded demo (`pnpm sandbox:demo`), at 1280×720: home with a failed thread selected, the plan thread, a subconversation, thread metrics, agent details, the code thread, the database view. They were taken from `data/browser/base/`, which is not committed.

## Design critique (design-critique)

### Overall impression

All the data is there and the parts work, but the page reads as three stacked lists in a narrow sidebar beside a chat. The biggest opportunity is to make the thread the centre: its title, its flow, and what it waits for, in one place.

### Usability

| Finding | Severity | Recommendation |
| --- | --- | --- |
| The thread list, the main navigation, sits below Needs you and five agent cards, off-screen at 720 px. | 🔴 Critical | Move threads to the top of the rail; agents become a compact roster below. |
| The subconversation tree overflows its panel sideways: researcher, writer and the message counts are cut off on the plan thread. | 🔴 Critical | Draw the tree as a vertical indented outline that cannot overflow. |
| After a reload, a failed message shows no reason (t-demo-fail shows only the human's message); failures are known only from live events. | 🔴 Critical | Show failed messages from their stored status and `last_error`. |
| A pending question shows inline only when its `ask_human` audit row is in the log; the approval waiting in t-demo-code shows nowhere in its chat. | 🟡 Moderate | Show every pending question and approval of the thread at the end of its chat, from the pending lists. |
| There is no thread header: the only sign of the current thread is "posting to thread …" under the composer. | 🟡 Moderate | Add a header with the thread's title (first line), id and participants, plus Metrics and Stop. |
| The composer's recipient defaults to the first agent (coder) even in a thread with writer. | 🟡 Moderate | Default to the agent the human last wrote to in the thread. |
| Needs you cards squeeze arguments into 220 px; JSON wraps mid-word. | 🟡 Moderate | Needs you becomes a top-bar button with a count and a drawer; in-thread cards use the full chat width. |
| Database columns are a few characters wide; ids and headers break letter by letter ("_ro wid"). | 🟡 Moderate | Minimum column widths, no wrapping in ids, short ids with the full value on hover, horizontal scroll, sticky header. |
| "open conversation" repeats on every agent-to-agent row. | 🟢 Minor | Hop rows show the first line of the message and one "Open" action. |
| Agent details show the absolute workspace path. | 🟢 Minor | Fine locally; keep it but in monospace and allow wrapping. |

### Visual hierarchy

- **What draws the eye first:** the blue-bordered Needs you cards in the sidebar. That is right for urgency, wrong for size: they push everything else down.
- **Reading flow:** sidebar top to bottom, then the chat; the tree is ignored because it is small and cut.
- **Emphasis:** the human's messages and agent outputs look alike (white boxes, blue vs green left border). Identical timestamps on every row add noise.

### Consistency

| Element | Issue | Recommendation |
| --- | --- | --- |
| Type | Six sizes (11, 12, 13, 14, 15 px and 0.95 rem); 12 px used 18 times, 11 px three times. | Scale 12/13/14/16/18, nothing under 12. |
| Buttons | Tabs, option buttons, Send, Approve, links styled as buttons, and "close" links all differ. | One Button component with four variants. |
| Status | "needs you" bold blue on cards, amber "thinking", red "error"; tree nodes use border colours only. | One Status: a dot plus a word, same colours everywhere. |

### What works well

- Live events keep everything current without reloading.
- Markdown renders well in bubbles; the details drawer has rich, well-structured content.
- The metrics panel is clear and complete.

### Priority recommendations

1. **New shell:** top bar with views and Needs you; rail with threads first and a compact agent roster; a thread header.
2. **Vertical flow tree** with the subconversation below it.
3. **The chat shows everything about the thread:** stored failures, pending questions and approvals inline, distinct human and agent bubbles, compact hop rows.

## Accessibility audit (accessibility-review)

**Standard:** WCAG 2.1 AA. Contrast computed from the CSS tokens.

| # | Issue | Criterion | Severity | Fix |
| --- | --- | --- | --- | --- |
| 1 | Amber `--think` text is 3.39:1 on the page background (light). | 1.4.3 | 🔴 Critical | `--warn` `#8a5600` (5.64:1). |
| 2 | Input, option button and tree node borders are 1.2–1.3:1. | 1.4.11 | 🟡 Major | `--border` for controls (≥ 3:1); `--line` only for dividers. |
| 3 | 11–12 px meta text in many places. | 1.4.4 (readability) | 🟢 Minor | Minimum 12 px, 13 px for meta. |
| 4 | Tree nodes are SVG groups with `role="button"`; the cut-off ones cannot be reached by pointer. | 2.1.1 | 🟡 Major | Real `<button>` rows in the outline. |
| 5 | Reject asks for its reason with `window.prompt`. | 3.3.2 | 🟢 Minor | An inline reason field. |
| 6 | Tabs are buttons with `aria-pressed`. | 4.1.2 | 🟢 Minor | Navigation links with `aria-current="page"`. |
| 7 | Focus styles are the browser default and invisible on some custom buttons. | 2.4.7 | 🟡 Major | One `:focus-visible` outline for all. |

Dark mode: all tokens pass (≥ 5.8:1 text, ≥ 3.3:1 borders).

## Copy (ux-copy)

| Element | Before | After |
| --- | --- | --- |
| Composer placeholder | "Write a haiku about message queues (Enter sends, Shift+Enter adds a line)" | "Message planner… (Enter to send, Shift+Enter for a new line)" |
| New thread | "+ new thread" | "New thread" (button) |
| Hop row action | "open conversation" | "Open" (labelled "Open planner ↔ researcher") |
| Agent output label | "planner output" | the bubble header: "planner to you" |
| No thread | (an empty chat) | "No thread selected. Pick one on the left, or write below to start a new one." |
| Stop tooltip | "Cancel every queued or running message in this thread" | "Cancel this thread's queued and running messages" |

## Tasks

One branch, `iter9/loop-1`, one commit per task.

1. **Tokens and base styles.** New tokens, type scale, focus ring, Button, Status, Badge and Avatar styles; the old colour names map to the new ones.
2. **Shell.** Top bar (views as links, Needs you button and drawer, connection), the rail (New thread, threads with status markers, agent roster), the three-column grid and its breakpoints.
3. **Agents view.** The agent cards move to their own view, in a grid, with live metrics, queued and running counts, and details.
4. **Thread header and composer.** Title, id, participants, Metrics, Stop, the Flow button below 1100 px; the recipient defaults to the last agent the human wrote to; new placeholder.
5. **Chat.** Human bubbles on the right, agent bubbles on the left with avatars; hop rows; stored failures from message status; pending questions and approvals of the thread at the end of the chat; the empty state.
6. **Flow tree.** A vertical outline of the subconversation graph (BFS parent; cross links as reference rows; subagents as children), rows as buttons with a details button; the selected subconversation below it. ADR (supersedes the drawing part of ADR 0044).
7. **Database table.** Minimum widths, short ids, sticky header, horizontal scroll.
8. **Tests and docs.** Page tests for the new structure, the seeded demo script (`pnpm sandbox:demo`), ADR for the layout and the demo seed, README.

## Verification

Screenshots of `pnpm sandbox:demo` in headless Chromium at 1280×720, 1000×700 and 860×700. The states covered: the plan thread, a subconversation, a subagent's runs, metrics, the code thread with its approval, the Needs you drawer, agent details, the Agents view, the Database view, the flow drawer on narrow screens, and keyboard focus. Two rounds of fixes were made inside the loop after looking at them:
- the thread column inherited the rail row's `.thread` styles;
- titles showed raw markdown;
- the subagent icon was missing from the font;
- the panel composer was cramped;
- a cancelled thread was marked "failed";
- the placeholder wrapped;
- the pending question sat above the agent's last message;
- "idle" repeated in the tree;
- the flow drawer covered its own button;
- database values wrapped;
- the seed's approval flow did not match a real run.

### Requirement check

| R | Status | Where checked |
| --- | --- | --- |
| R1, R29 | ✅ | outline row → subconversation with its composer |
| R2 | ✅ | bubbles, cards, panel |
| R3, R32, R33 | ✅ | details drawer (from the roster, the Agents view, a tree row); Escape |
| R4, R34 | ✅ | Database view: short ids, folded values, older rows |
| R5 | ✅ | tests (Enter, Shift+Enter) |
| R6, R30 | ✅ | subagent row → runs; agent row's details button |
| R7, R19 | ✅ tests, ⚠️ not seen live | thinking row and agent cards show live metrics; the demo has no running turn |
| R8, R31 | ✅ | Metrics in the thread header |
| R9, R14, R26 | ✅ | question inline at the end of the chat and in the drawer; checkboxes and free text in tests |
| R10, R27 | ✅ tests, ⚠️ not seen live | Stop in the header while the thread has work |
| R11, R13 | ✅ | connection state, three views |
| R12 | ✅ tests, ⚠️ not seen | the error shows above the composer |
| R15 | ✅ | approval inline and in the drawer, reason typed in the card |
| R16, R17, R18 | ✅ | roster and agent cards; broken agent in tests |
| R20 | ⚠️ | id, relative time and first line are shown, but **who started the thread was dropped** |
| R21, R22, R23, R24, R25 | ✅ | new thread; bubbles; hop rows; tool rows with ✓ ✗ ?; failures with reasons |
| R28 | ✅ | outline rows with state (when not idle) and message counts |
| R35 | ✅ light, ⚠️ dark not seen | tokens pass AA in both themes; focus ring seen; dark mode not captured |
| R36 | ✅ | 1280, 1000 (flow drawer) and 860 wide |
| R37 | ✅ | no new dependencies |

### Findings for loop 2

| # | Finding | Severity |
| --- | --- | --- |
| 1 | The rail no longer says who started a thread (R20): it matters for threads started by a source (`source:webhook`). | 🟡 Moderate |
| 2 | The live states (thinking row, live metrics on cards, Stop, an error) were never seen, because the demo has no running turn. | 🟡 Moderate |
| 3 | Dark mode was never seen: injecting the dark rules did not change the screenshot. Emulate `prefers-color-scheme: dark` instead. | 🟡 Moderate |
| 4 | Every tool call is its own row; a real Claude turn makes dozens. Group a turn's tool calls into one row that expands. | 🟡 Moderate |
| 5 | The flow panel is mostly empty when nothing is selected. | 🟢 Minor |
| 6 | The Agents view leaves most of the screen empty and shows nothing about what each agent is doing. | 🟢 Minor |
