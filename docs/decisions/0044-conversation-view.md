# 0044. Conversation view: main chat, a hand-drawn subconversation tree, the human picks the recipient

- Status: accepted
- Date: 2026-12-01

## Context

The human asked that, when talking with an agent in a thread, the calls between other agents show in a right-hand panel of the same conversation, as a directed graph of subconversations rooted at the human. They should be able to select one, review it and write into it ([iteration 6](../plan/iteration-6/README.md), requirement 1). E2 provides the graph and messages API (ADR 0043). The human chose a simple hand-drawn tree over a graph library, and picking the recipient when writing into a subconversation (plan decisions 5 and 6).

## Decision

- **Main chat (left):** the selected thread as the human sees it.
  - Messages from the human or an outside source.
  - The rows (output, gate asks and denials, notes, failures) of the agents those senders wrote to: the "front" agents.
  - A message between agents shows as a one-line link ("open conversation") when one side is a front agent. Conversations further down live only in the panel.
  - `mainChat()` in `web/src/chat.ts` computes this from the same rows as before.
- **Panel (right):** the thread's graph from `GET /api/threads/:id/graph`, drawn as SVG by `layoutGraph()` in `web/src/layout.ts`.
  - **Placement:** a node's column is its breadth-first distance from the root; outside senders the root cannot reach sit in column 0. Its row is its order of first appearance within the column. Nodes never share a place.
  - **Edges:** a forward edge is an elbow from the right side of one node to the left side of the next. An edge to the same or an earlier column (an agent reached twice) is a curve below both nodes. An agent stays one node however many paths reach it.
  - **Nodes** show the agent's live state (thinking, waiting, error) by their border. **Arrows** show the subconversation's message count.
  - Arrows and nodes are focusable buttons (Enter or Space). A node selects the conversation it was first reached through.
- **Selected conversation:** below the tree, its messages in both directions in markdown (`GET /api/threads/:id/messages?a=&b=`), and a composer.
  - **Writing into it:** the human picks the recipient from the conversation's agents (the human and sources are not offered). The message is an ordinary human message in the same thread (`POST /api/messages` with `thread`).
- **Freshness:** the thread list (now from `GET /api/threads`), the graph and the open conversation refetch 150 ms after `message_queued` events. Node states update from live events without a fetch.

## Consequences

- The human's conversation stays readable when agents delegate deeply, and every delegation is one click away.
- A message written into a subconversation is from `human`, so it becomes a `human → agent` edge in the tree. The agent sees it as the human talking to it in the same thread, with the thread's history.
- The layout is fine for tens of nodes. If threads grow larger, the layout function is the one place to change, for example to use a library.
- Agents' outputs from turns triggered by other agents appear in the main chat only for front agents. A deeper agent's own output text is not shown in the panel; only its messages are. Showing it is a later choice if needed.
