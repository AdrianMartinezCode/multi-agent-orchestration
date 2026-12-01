# Iteration 6 plan: the page as a React app

Status: draft. Requirements captured from the human (2026-12-01); epics not planned yet.

Scope comes from [architecture.md § Iterations 2 to 6](../../architecture.md#iterations-2-to-6) and [§ UI](../../architecture.md#ui-iteration-2). The single-file page (ADR 0019) is hard to customise; this iteration replaces it with a React app built by a small build step, keeping the same API, live events, access checks and the no-HTML-from-strings rule. Words used below (thread, subconversation, instance) are defined in [architecture.md § Conversations and instances](../../architecture.md#conversations-and-instances).

## Requirements from the human

1. **Conversation with a subconversation graph.** When the human talks with an agent in a thread, every message between other agents in that thread shows in a right-hand panel of the same conversation.
   - The panel shows the thread's subconversations as a directed graph rooted at the human: A asks B, B asks C, C asks D gives `human → A → B → C → D`.
   - Selecting a node or edge opens that subconversation (all its messages, both directions) so the human can review what happened.
   - The human can write into a selected subconversation.
2. **Markdown rendered.** Message bodies and final answers are markdown and are shown formatted, without building HTML from strings (sanitised rendering).
3. **Agent details in one click.** One button per agent shows everything about it: its definition (`agent.md` frontmatter and prompt), the rules that apply to it, its sessions, its pending messages and approvals, and its internal loop (turns, model calls, tool calls).
4. **Database tab.** A separate tab shows the stored data about agents (messages, turns, audit, sessions, approvals, schedules), read-only.
5. **Message input.** Enter sends the message; Shift+Enter inserts a new line.

## Notes for planning

- **The graph needs a cause link.** Messages today carry `thread`, `from`, `to` and `hops`, but not which delivery's turn sent them, so "B asked C *because* A asked B" can only be guessed from order. A `cause` column (the id of the message whose turn sent this one; empty for human and `source:*` messages) makes the graph exact. Sends already commit with their turn (ADR 0014, 0023), so the turn's message id is at hand.
- **Writing into a subconversation** is a human message in the same thread to one of the two agents. Which agent receives it, and whether it carries the subconversation as context, is an epic decision.
- **Agent details and the DB tab need read endpoints** (per-agent rules from `reachable/2` and the rule files, sessions, turns with their model and tool events). Turn-level detail beyond what `turns` and `audit` store today (each model call, each tool call) is live-only (ADR 0017); either it is stored or the view shows only what is stored.
- **Parity first.** Everything the single-file page does (agent board, live transcript, post box, "Needs you" panel, `reachable/2`) works in the React page before new views are added.
- Supersedes ADR 0019 when built.

## Related questions (not in this iteration's scope unless planning pulls them in)

Static and instantiated agents, which instance gets a message, effort for Claude agents and Claude subagents are recorded with their current answers in [architecture.md § Conversations and instances](../../architecture.md#conversations-and-instances).
