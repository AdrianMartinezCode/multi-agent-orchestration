# 0060. A thread-centred page, the flow as an outline, a seeded demo

- Status: accepted
- Date: 2026-12-02
- Supersedes: the SVG drawing of the tree in [0044](0044-conversation-view.md) (the conversation view itself stays)

## Context

Iteration 9 reworks the page ([plan](../plan/iteration-9/README.md)). The critique of the old page (loop 1) found:
- the thread list, the main navigation, below Needs you and five agent cards, off-screen at 720 px;
- a subconversation tree drawn left to right in SVG that overflowed its 340 px panel, cutting off agents and message counts;
- failures known only from live events, so a reload showed a failed message with no reason;
- questions and approvals squeezed into a 220 px sidebar;
- contrast failures (amber text at 3.4:1, control borders at 1.3:1).

Checking the page in a browser ([0056](0056-browser-check.md)) also needed data showing every state without paying for model calls.

## Decision

- **Layout.** A top bar, then three columns:
  - The **top bar** holds the views (Threads, Agents, Database), a **Needs you** button with the count of pending questions and approvals that opens a drawer, and the connection state.
  - The **rail** holds New thread, the threads with markers (running, needs you, failed, stopped) and a one-line roster of agents. The full agent cards move to the Agents view.
  - The **thread** has a header (the title, id, agents, Metrics, Stop), the chat and the composer.
  - The **flow panel** shows the thread's subconversations.
- **The flow is an outline, not a drawing.** Each row is an agent reached in the thread, under the row of the subconversation its first message was caused by (the graph's `parent`). Messages from the human or a source start top-level rows. Subagents are child rows of their agent's first row. An agent reached twice appears twice. Anything that cannot be placed goes to the top level. Rows are real buttons, so they never overflow sideways and are reachable by keyboard. Below 1100 px the panel is a drawer.
- **The chat shows the whole thread.**
  - The human's bubbles are on the right, agents' on the left with avatars, and agent-to-agent messages are compact rows that open their subconversation.
  - A failed message shows its stored `last_error`. A released turn reads "will retry", a cancel "cancelled by you".
  - The thread's pending questions and approvals wait at the end of the chat, as well as in the drawer.
  - The composer defaults to the agent the human last wrote to.
- **One design system** in `web/src/styles.css`: tokens with AA contrast in both themes, a type scale with nothing under 12 px, one focus ring, shared Button, Status (a dot plus a word), Badge and Avatar. It is described in the iteration's [design spec](../plan/iteration-9/design.md).
- **Rejecting** an approval takes the reason in the card, not `window.prompt`. Drawers close on Escape and return focus.
- **`pnpm sandbox:demo`** seeds a fresh `data/sandbox` database through the store and `commitTurn` (`scripts/seed-demo.ts`). It contains threads, a subconversation tree, a subagent, metrics, tool calls, a pending question, a pending approval, a failure and a cancel. Nothing is left queued, so no turn runs and no model is called.

## Consequences

- The tree no longer shows edges between nodes, only nesting; a subconversation is opened by its row. Cross links (an agent reached by two others) show as two rows.
- Tests query the new structure; Vitest's per-test timeout is 15 s, because role queries over the larger page passed 5 s on a loaded machine.
- Later loops of iteration 9 refine this layout from browser screenshots; their changes are noted in the design spec.
