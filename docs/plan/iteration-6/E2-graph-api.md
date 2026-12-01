# E2. Cause link and thread graph

Status: done
Depends on: none
Read first: [README decisions 3, 4](README.md), [ADR 0040](../../decisions/0040-subconversations-and-agent-kinds.md), ADR [0014](../../decisions/0014-atomic-turn-commit.md), [0023](../../decisions/0023-agentbus-mcp-endpoint.md), [0037](../../decisions/0037-approvals-grants.md), `src/store/schema.ts`, `src/loop.ts`, `src/approvals.ts`, the agentbus route

## Goal

The server can say, for any thread, which agent asked which, and because of which message.

## Scope

- Schema version 6: `messages.cause TEXT` (nullable) and an index on `thread`. `Envelope.cause?: string`.
- Set `cause` to the delivered message's id for sends committed with a turn (native `send_message`, agentbus `send_message`) and for approval wake-ups (the message whose turn asked). Human messages and `source:*` events leave it empty.
- `GET /api/threads`: threads newest first with root sender, first body line, message count, last activity.
- `GET /api/threads/:id/graph`: `{ root, nodes, subconversations: [{ id, a, b, opener, count, first, last }], edges: [{ from, to, subconversation }] }`. Root is `human` or `source:<name>`. An edge goes from the opener (sender of the first message between the pair) to the other agent; the parent of a subconversation is found through the first message's `cause` (fallback by order for messages without one). Messages from the root to an agent give `root → agent` edges.
- `GET /api/threads/:id/messages?a=&b=`: the messages between two agents (or the root and an agent), in order.

## Acceptance

- [x] Store test: a native send and an agentbus send carry the delivering message's id as `cause`; a wake-up carries the asking message's id; a store at version 5 migrates and keeps its rows.
- [x] Graph test: human → planner → coder → researcher, with replies both ways, gives three subconversations and edges `human → planner`, `planner → coder`, `coder → researcher`; a second path to an agent adds an edge, not a node; rows without `cause` fall back by order.
- [x] API test: the three endpoints, with token and Host checks.

## ADRs to write

- [0043](../../decisions/0043-message-cause-thread-graph.md): messages record their cause, and the thread graph is derived on read (README decisions 3 and 4, in one ADR since they were built together).

## As built

- **Store:**
  - The schema is at version 6, with `messages.cause` and `Envelope.cause?`.
  - The migration checks `table_info(messages)` instead of `user_version`, so a test database at version 2 with no `messages` table still opens.
  - The `messages_thread` index was already there.
  - New: `store.threads(limit)` (`listThreads` in `src/store/threads.ts`) and `store.threadMessages(thread)`.
- **Where `cause` is set:** `commitTurn` sets `cause: turn.trigger.id` on every outgoing message, which covers native and agentbus sends in one place. `decideApproval` sets `cause: approval.messageId`.
- **Graph:**
  - `src/graph.ts` has `threadGraph`, `pairKey` and `conversationMessages`.
  - Planned as `parent` through the cause, built as a `parent` field on each subconversation: a pair id, or the outside sender.
  - Edges from an outside sender carry `subconversation: null`. The human's own messages are one of these conversations: `?a=human&b=planner`.
- **Routes:** `src/server/threads-route.ts`, mounted after the approval routes.
- **Tests:**
  - `test/graph.test.ts`: a chain with replies, a second path, the fallback without a cause, a thread rooted at a source with a later human message, an empty thread; the API's list, graph, messages, 400 and 404, token and Host checks.
  - Existing tests now assert `cause` for a native send (`loop.test.ts`), an agentbus send (`claude-runner.test.ts`) and a wake-up (`approvals.test.ts`).
  - Migration of a v5 `messages` table: `store.test.ts`.
