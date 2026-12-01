# E2. Subagents on the page

Status: planned
Depends on: E1
Read first: [ADR 0044](../../decisions/0044-conversation-view.md), [0045](../../decisions/0045-turn-steps-agent-details.md), `web/src/components/AgentDetails.tsx`, `web/src/components/ThreadGraph.tsx`, `src/graph.ts`

## Goal

The human sees each subagent an agent used, and what it did.

## Scope

- Details panel: a turn's steps nest subagent steps under the subagent tool call that started them (type, prompt, its replies and tool calls with decisions).
- Main chat and transcript: a line `coder used subagent Explore` when a subagent starts, from the live events and stored steps.
- Conversation tree: `GET /api/threads/:id/graph` adds `subagents: [{ agent, type, turns, calls }]` from the steps of the thread's turns; the tree draws each as a small dashed node attached to its agent; clicking it opens that agent's details at the turn.

## Acceptance

- [ ] Graph test: a thread whose turn stored subagent steps lists the subagent under its agent.
- [ ] Component tests: nested steps in details; a dashed subagent node in the tree; the transcript line.

## ADRs to write

- None expected: extends ADR 0044 and 0045 (note it in their As built if nothing new is decided).
