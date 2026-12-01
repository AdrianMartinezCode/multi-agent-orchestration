# 0052. A subagent node shows its runs; the tree refreshes on turn end

- Status: accepted
- Date: 2026-12-01
- Changes: the click behaviour of subagent nodes from iteration 7 E2 (built on [0048](0048-claude-subagents.md) and [0044](0044-conversation-view.md))

## Context

The human tested iteration 7 and reported two problems:

- **The wrong target:** clicking a subagent node in the tree opened the agent's details, while the human expected to see the subagent itself.
- **A stale tree:** a new subagent sometimes did not show until the thread was selected again. The page refetched the graph only after `message_queued`. A turn's steps, and so its subagents, are stored when the turn commits, and a turn that only answers the human, or the human in a thread whose turn sent nothing, queues no message.

## Decision

- **Choosing a subagent node shows its runs in the right panel**, where a chosen subconversation shows its messages. Choosing a node clears the chosen subconversation, and the other way round.
- **`GET /api/threads/:id/subagents?agent=&type=`** returns each run of that (agent, type) in the thread, oldest first. Each run has:
  - the starting call's id, the message whose turn started it, the description and the prompt;
  - the subagent's steps (replies and gated tool calls);
  - `report`, the subagent's last reply's text. The tool result the agent got back is not visible to the hook, so this is the closest stored view of it.
- **The panel** draws each run as a conversation: the agent's prompt to the subagent, its steps (`TurnSteps`), then its report. A link opens the agent's details.
- **Refresh:** the page refetches the graph, the open conversation and the open runs on `turn_finished` as well as on `message_queued`. The refetch is debounced, as before.

## Consequences

- A subagent is shown as what it is: a delegated piece of the agent's turn, with its own prompt and result.
- One more refetch per finished turn: cheap, and debounced with the existing one.
