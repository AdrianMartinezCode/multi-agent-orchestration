# 0043. Messages record their cause; the thread graph is derived on read

- Status: accepted
- Date: 2026-12-01

## Context

The conversation view ([iteration 6](../plan/iteration-6/README.md), requirement 1) draws a thread's subconversations as a graph rooted at the human (ADR 0040): A asks B, B asks C. Messages carried `thread`, `from`, `to`, `hops` and sometimes `replyTo`, but not which delivery's turn sent them. From order alone, "B asked C *because* A asked B" is a guess whenever two chains run in one thread.

## Decision

- **`messages.cause`** (schema version 6) holds the id of the message whose turn sent this one.
  - `commitTurn` sets it for every message a turn sends. Native sends and agentbus sends both go through it (ADR 0014, 0023), so one place covers both kinds of agent.
  - An approval wake-up's cause is the message whose turn asked (ADR 0037).
  - Human messages and `source:*` events have no cause.
  - `Envelope.cause` is optional.
- **Migration:** opening a database whose `messages` table lacks the column adds it (`ALTER TABLE`). The check looks at the columns, not the version number, because a table from any older version may be missing it.
- **The graph is derived on read** by `threadGraph(thread, messages)` in `src/graph.ts`. Nothing about the graph is stored besides `cause`.
  - **Nodes:** every sender and receiver, in order of first appearance, of kind `human`, `source` or `agent`. The root is the sender of the first message.
  - **Subconversations:** one per unordered pair of agents (id `a~b`, sorted), with the opener (sender of the first message between them), a count, and first and last times.
  - **Parent of a subconversation:** the conversation that holds its first message's cause, which is the pair the cause message was in, or the outside sender. For a message without a cause (written before version 6), it is the latest earlier message delivered to the sender.
  - **Edges:** one per subconversation, from the opener to the other agent. Each outside sender has one edge to each agent it wrote to, with `subconversation: null`. An agent reached by two paths stays one node with two incoming edges.
- **API** (page token, same checks):
  - `GET /api/threads?limit=`: id, root, title (first line of the first message), message count and last activity, most recently active first.
  - `GET /api/threads/:id/graph`.
  - `GET /api/threads/:id/messages?a=&b=`: the messages between `a` and `b` in both directions, or the whole thread with neither. Giving only one is 400; an unknown thread is 404.

## Consequences

- The graph is exact for new messages and a best guess for old ones.
- Deriving on read costs one query per thread. Threads are small; if they grow, the query is the place to add caching.
- The graph shows who opened each conversation. Who answered whom inside one is the message list, in order.
- `cause` is also the chain a later view could use to show "why did this agent act" for any single message.
