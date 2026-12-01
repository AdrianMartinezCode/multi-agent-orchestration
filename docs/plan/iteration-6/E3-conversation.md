# E3. Conversation view

Status: done
Depends on: E1, E2
Read first: [README decisions 5, 6](README.md), [ADR 0040](../../decisions/0040-subconversations-and-agent-kinds.md), `src/post.ts`

## Goal

The human talks with an agent in a thread and, beside it, reviews and joins every subconversation that came out of it.

## Scope

- Thread list (from `GET /api/threads`) and "new thread with <agent>".
- Main chat: the root's messages with the chosen agent, in markdown, with the `Composer`; live updates from events.
- Right panel: the subconversation tree from `GET /api/threads/:id/graph`, drawn as SVG by a small layout function (column = depth, row = first appearance); nodes show the agent and its state, edges show message counts; updates live.
- Selecting an edge (or a node's incoming edge) shows that subconversation's messages, both directions, labelled by sender.
- Writing into a subconversation: the composer under it has a recipient picker with its two agents; sending posts a human message in the same thread to the chosen agent.

## Acceptance

- [x] Unit test: the layout function places a chain, a fan-out and a node reached twice without overlap.
- [x] Component test: the tree renders nodes and edges from a mocked graph; clicking an edge loads that pair's messages; sending from the subconversation composer posts `{ to, thread, body }` with the picked agent.
- [ ] Manual (in E5): checklist item 5.

## ADRs to write

- [0044](../../decisions/0044-conversation-view.md): the tree is hand-drawn SVG, and the human picks the agent when writing into a subconversation (README decisions 5 and 6, in one ADR with the main chat rule).

## As built

- **Main chat:** `web/src/chat.ts` has `mainChat(state)` and `isOutside`, `Pair` and `samePair`.
  - The main chat holds messages from the human or a source, and the rows of the front agents (those the human or a source wrote to).
  - Messages between agents become link rows when one side is a front agent.
  - Keys are row indexes, which are stable because rows are only appended.
  - The plan's "root's messages with the chosen agent" became "with every agent the root wrote to", so a thread where the human talks to two agents stays one chat.
- **Layout:** `web/src/layout.ts` has `layoutGraph(graph)`, which returns placed nodes, edge paths and label positions, and the overall size.
- **Components:**
  - `web/src/components/ThreadGraph.tsx`: the SVG. Arrows and nodes are focusable `role="button"` groups (a Biome ignore explains that SVG cannot hold `<button>`), and the `<svg>` has a `<title>`.
  - `ConversationPanel.tsx`: fetches the graph and the conversation, shows the messages in markdown, and has the recipient picker plus `Composer`.
  - `Transcript` now takes the chat items and an `onOpen` callback.
  - `ThreadList` takes the threads from the API and shows the root.
- **App:**
  - Threads come from `GET /api/threads`.
  - A `version` counter, bumped 150 ms after `message_queued` (debounced), drives the refetches.
  - The selected pair resets when the thread changes.
  - The layout is three columns: side, chat, and a panel of 40% (at least 300 px).
- **Tests:**
  - `web/test/layout.test.ts`: chain, fan-out, an agent reached twice, unreachable outside senders, and no overlaps.
  - `web/test/chat.test.ts`: the main chat filter.
  - `web/test/app.test.tsx`: the tree's arrows render; clicking one loads that pair; writing into it posts `{ to, thread, body }` with the picked agent; a link in the main chat opens the conversation.
- **Real check** (`pnpm cli serve`, scratch DB, Claude agents):
  - human → coder "ask researcher for the capital of Australia"; coder → researcher; researcher → coder "Canberra"; coder answered.
  - `GET /api/threads/g1/graph` gave the edges `human → coder` and `coder → researcher`, with the subconversation `coder~researcher` (two messages, parent `human`, from the stored cause).
  - The page itself was not clicked, because no browser is available here. Checklist item 5 in E5.
