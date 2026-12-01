# E3. Conversation view

Status: planned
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

- [ ] Unit test: the layout function places a chain, a fan-out and a node reached twice without overlap.
- [ ] Component test: the tree renders nodes and edges from a mocked graph; clicking an edge loads that pair's messages; sending from the subconversation composer posts `{ to, thread, body }` with the picked agent.
- [ ] Manual (in E5): checklist item 5.

## ADRs to write

- The tree is hand-drawn SVG (README decision 5).
- Writing into a subconversation: the human picks the agent (README decision 6).
