# Design spec (iteration 9)

The design spec of the page. Each inner loop updates it; the "Changed in loop N" notes at the end say what moved.

## Principles

1. **The thread is the unit of work.** The human picks a thread, sees its conversation, its flow between agents, and what it waits for, in one place.
2. **What needs the human comes first.** Questions and approvals show where they happen (in the thread) and in one global place (the Needs you button), never only in a narrow sidebar.
3. **Agents are scanned, not read.** One line per agent in the rail (status dot, name, state). The full cards live in the Agents view.
4. **Colour never carries meaning alone.** Every status has a word or an icon next to its colour.
5. **One system.** All colours, sizes and spaces come from the tokens below; components reuse the same few patterns.

## Layout

```
┌ top bar ───────────────────────────────────────────────────────────────────┐
│ Agents   [Threads] [Agents] [Database]            [● Needs you 2]  ● live  │
├ rail 264 ────────┬ thread ─────────────────────────────┬ flow 340 ──────────┤
│ [+ New thread]   │ Title (first line)        Metrics Stop│ FLOW              │
│ THREADS          │ t-demo-plan · planner, researcher …  │ human              │
│ ▸ Plan a short…  │──────────────────────────────────────│ └ planner     4    │
│   2 agents · 5m ●│  agent bubbles left, human right     │   ├ researcher 2   │
│ ▸ Fix the typo…  │  agent→agent hops as compact rows    │   │ └ Explore      │
│ AGENTS           │  inline question / approval cards    │   └ writer     3   │
│ ● planner  idle  │                                      │────────────────────│
│ ◐ coder thinking │──────────────────────────────────────│ selected: planner ↔│
│                  │ To [planner ▾]  [message box ] [Send]│ researcher msgs +  │
│                  │                                      │ composer           │
└──────────────────┴──────────────────────────────────────┴────────────────────┘
```

- **Top bar (48 px):** the name, the three views as tabs (`aria-current`), the Needs you button with its count (opens a drawer with every pending question and approval), and the connection state (a dot and a word).
- **Rail (264 px):** New thread, then the thread list (title = first line, meta = agents involved and relative time, a status marker: running, needs you, failed), then the agent roster (one line per agent: status dot, name, state; clicking opens details).
- **Thread (flexible):** a header (the title, the id, participants, Metrics and Stop), the conversation, the composer. With no thread selected: an empty state that says how to start.
- **Flow (340 px):** the thread's subconversations as an indented tree (a vertical outline, so it never overflows sideways). A row selects that subconversation and shows its messages and a composer below the tree. Each agent row has a details button. Subagents are child rows with their own icon. Metrics open in the same panel.
- **Below 1100 px** the flow panel becomes a drawer opened by a Flow button in the thread header. **Below 900 px** the rail narrows to 220 px.
- **Drawers:** agent details and Needs you slide in from the right over the page (640 px), close with Escape or the close button, and return focus.

## Tokens

CSS custom properties in `web/src/styles.css`. Contrast is measured against `--bg`, `--surface` and `--sunk`.

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--bg` | `#f5f5f2` | `#141413` | page background |
| `--surface` | `#ffffff` | `#1e1e1c` | panels, cards, bubbles |
| `--sunk` | `#efefeb` | `#262624` | code, hover, selected rows |
| `--ink` | `#1b1b19` | `#ececE6` | text (≥ 12.7:1) |
| `--muted` | `#5c5c57` | `#a3a39c` | secondary text (≥ 5.1:1) |
| `--line` | `#e3e3de` | `#30302d` | dividers (decorative only) |
| `--border` | `#8a8a83` | `#75756e` | input and control borders (≥ 3:1) |
| `--accent` | `#2a55c9` | `#86a6ff` | links, primary buttons, focus, selection (≥ 5.5:1) |
| `--accent-soft` | `#e9effc` | `#22304f` | the human's bubbles, selected rows |
| `--warn` | `#8a5600` | `#e3ad55` | thinking, needs you (≥ 5.3:1) |
| `--bad` | `#b42318` | `#ff8a7a` | errors, Stop, Reject (≥ 5.7:1) |
| `--ok` | `#1f6e3d` | `#71c794` | done, Approve, allowed (≥ 5.4:1) |

- **Type:** system UI font. Sizes 12 (caps section labels, 600 weight), 13 (meta), 14 (body), 16 (thread title, 600), 18 (view titles). Monospace 12.5 for ids, code and arguments. Line height 1.45. No text below 12 px.
- **Space:** 4, 8, 12, 16, 24, 32 px.
- **Radius:** 6 px for controls, 10 px for cards and bubbles, 999 px for pills.
- **Elevation:** one shadow, for drawers and popovers only.
- **Focus:** a 2 px `--accent` outline, 2 px offset, on every interactive element (`:focus-visible`).
- **Targets:** buttons at least 32 px high; icon buttons 32×32.

## Components

| Component | Variants and states | Notes |
| --- | --- | --- |
| Button | primary, secondary, ghost, danger; hover, focus, disabled | the verb names the outcome: "Send", "Approve", "Stop" |
| Status | idle, thinking, needs you, error | a dot plus a word; thinking pulses unless `prefers-reduced-motion` |
| Badge | route (`claude-code`), count | pill, 12 px |
| Avatar | one per agent | the agent's initial in a circle; hue from a fixed set of six, always next to the name |
| Bubble | human (right, `--accent-soft`), agent (left, `--surface`) | header: avatar, name, "to X", time; body: markdown |
| Hop row | agent → agent | one line: avatar, "planner → researcher", the first line of the message, Open |
| Live row | thinking, tool call | the agent's status, the latest tool calls with ✓ ✗ ?, live metrics |
| Needs-you card | question, approval | same card inline in the chat and in the drawer |
| Tree row | human, agent, subagent, cross link | indentation guides, message count, details button |
| Data table | database rows | sticky header, monospace ids shortened with the full value on hover, horizontal scroll |

## Copy

- Views: "Threads", "Agents", "Database". The word is "thread" everywhere, as in the CLI.
- Composer placeholder: "Message planner… (Enter to send, Shift+Enter for a new line)".
- Empty states say what the area is, why it is empty, and how to start, e.g. "No thread selected. Pick one on the left, or write below to start a new one."
- Stop: "Stop", with the tooltip "Cancel this thread's queued and running messages".
- A failure reads "`<agent>` stopped: `<reason>`"; a cancel reads "`<agent>` stopped: cancelled by you".

## Changed in loop 1

- Built as specified ([ADR 0060](../../decisions/0060-thread-centred-page.md)), with these changes after the loop's screenshots:
  - Pending questions always wait at the end of the chat, not where they were asked.
  - The tree shows an agent's state only when it is not idle.
  - The composer's keyboard hint moved under the box.
  - The flow drawer has its own Close button.
  - A released turn reads "will retry"; a cancelled thread is marked "stopped".

## Changed in loop 2

- See [loop 2](loop-2.md) and [ADR 0061](../../decisions/0061-live-sandbox-grouped-tools.md):
  - A turn's consecutive tool calls are one expandable row; groups with an ask or a denial start open.
  - An ask uses the warning color and says it waits for the human; a denial stays red.
  - The flow panel shows the thread's metrics when no row is selected.
  - Agent cards show last activity and recent threads; the rail names a thread's starter when it was not the human.
