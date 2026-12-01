# E2. Subagents on the page

Status: done
Depends on: E1
Read first: [ADR 0044](../../decisions/0044-conversation-view.md), [0045](../../decisions/0045-turn-steps-agent-details.md), `web/src/components/AgentDetails.tsx`, `web/src/components/ThreadGraph.tsx`, `src/graph.ts`

## Goal

The human sees each subagent an agent used, and what it did.

## Scope

- Details panel: a turn's steps nest subagent steps under the subagent tool call that started them (type, prompt, its replies and tool calls with decisions).
- Main chat and transcript: a line `coder used subagent Explore` when a subagent starts, from the live events and stored steps.
- Conversation tree: `GET /api/threads/:id/graph` adds `subagents: [{ agent, type, turns, calls }]` from the steps of the thread's turns; the tree draws each as a small dashed node attached to its agent; clicking it opens that agent's details at the turn.

## Acceptance

- [x] Graph test: a thread whose turn stored subagent steps lists the subagent under its agent.
- [x] Component tests: nested steps in details; a dashed subagent node in the tree; the transcript line.

## ADRs to write

- None expected: extends ADR 0044 and 0045 (note it in their As built if nothing new is decided).

## As built

- **Graph:**
  - `src/subagents.ts`: `subagentStarts` gives the allowed `Agent`/`Task` calls with an id. `threadSubagents` groups them by (agent, type), with `turns` and `calls` (the tool calls whose `parent` is one of those starts).
  - `ThreadGraph.subagents` is filled by the route from the stored steps of each message's turn; `threadGraph` itself returns `[]`.
  - A denied subagent call never ran, so it is not listed.
- **Tree:**
  - `layoutGraph` places each subagent in the column after its agent, below what is already there, joined by a dashed elbow. A subagent whose agent is not in the graph is skipped.
  - `ThreadGraph` draws it as a smaller dashed box labelled with the type and call count. Clicking it, or Enter, opens the agent's details.
  - The details open at the top, not at the turn. The turns there are listed newest first, so the turn is easy to find, and scrolling to it was not worth the state.
- **Details:** `web/src/components/TurnSteps.tsx` renders a turn's steps, moved out of `AgentDetails.tsx`. `nestSteps` in `web/src/steps.ts` puts a subagent's replies and calls in an `<ol aria-label="Subagent steps">` under the Agent call, and the call shows `Agent subagent Explore …`. A step whose parent is missing stays at the top level.
- **Transcript:**
  - An allowed `Agent` audit row reads `coder used subagent Explore  <description>`. A denied one reads like any denied tool.
  - The subagent's own tool calls show as the agent's, which is what they are to the gate (ADR 0048). The audit log does not store `parent`, so a reload could not tell them apart anyway.
- **No new ADR:** this displays what ADR 0048 stores, in the views of ADR 0044 and 0045. The only new wire field is `ThreadGraph.subagents`.
- **Tests:**
  - `test/graph.test.ts`: two Explore starts in one turn count as one turn with 2 calls, and a denied Plan is not listed.
  - `web/test/layout.test.ts`: column, no overlap, edge start, unknown agent skipped.
  - `web/test/steps.test.ts`: nesting, including an orphan step.
  - `web/test/agent-details.test.tsx`: nested list under the Agent call.
  - `web/test/thread-graph.test.tsx`: the dashed node and its click.
  - `web/test/model.test.ts`: the transcript line.
- **Real run (`serve`, real Claude Code):** coder used an Explore subagent to `ls`. The log shows `✓ Agent` and `✓ Bash`, and `/api/threads/g1/graph` gives `subagents: [{ agent: coder, type: Explore, turns: 1, calls: 1 }]`. Checking it in the browser is left to the E5 checklist.
