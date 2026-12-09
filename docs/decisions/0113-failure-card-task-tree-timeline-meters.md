# 0113. Failure card, task tree, agent sections, timeline and budget meters

- Status: accepted
- Date: 2026-12-09

## Context

Branch 2 of the agents page redesign (design t_cd0070fc, items 3, 4, 10 to 13; audit t_098c8305 findings 2, 3, 9, 10). A failed thread said only "max attempts reached", Tasks and Database did not reflow at 390 px, the Tasks list was flat with raw backticks, the agent drawer was a config dump that said "Nothing waiting" next to an approval card, and no budget was shown against its limit.

## Decision

- **Failure card** (`FailureCard.tsx`): "{agent} stopped after {n} attempts", the attempts the page saw (`failure-chain.ts`, from the released turns of that message) and the agent's `model:`. **Retry** resends the failed message in its thread (`useActions.retry`); there is no server retry route. It shows only for messages the human sent. "Retry with another model…" is **not built**: the server's post route takes no model, so an override needs a server change first. Your own cancel stays a grey line.
- **List → detail on a phone** (`ListDetail.tsx`): side by side from 700 px, one at a time below, chosen by the address (`/tasks/:id`, `/db/:table`), with a "‹ Back" link to the list's own address. Database rows become cards at that width by CSS (`td[data-label]`), with no second DOM.
- **Tasks** (`TaskList.tsx`, `task-list.ts`): a tree (subtasks under their parent; a subtask whose parent the filter hides is listed at the top), filters Open (default), Needs you, Working, Done, All with counts (a `fieldset` of `button[aria-pressed]`), input-required first, backtick spans as `<code>`, and a "New task" button that opens the form.
- **Agent drawer** (`AgentSections.tsx`): Role, Can talk to, Budget, Waiting on you; the old definition and rules sit behind "Raw definition". "Waiting on you" reads the page's own questions and approvals, the same state as the cards, so it cannot contradict them. The old "Pending" section is now "Queued messages".
- **Timeline tab** (`timeline.ts`, `TimelineView.tsx`): one lane per agent, a bar per turn (from its recorded duration), a hatched gap from when a question or approval was asked until now.
- **Budget meter** (`budget.ts`, `BudgetMeter.tsx`): spent of limit, `--warn` and "near limit" from 80 %. Used on the task list, the task header and the agent drawer.
- No new colour tokens; `styles/views.css` holds the new rules.

## Consequences

- Models per attempt are not shown: the store keeps only a message's last error, and the page sees the released turns only while it is open, so after a reload the card shows the stored error. Storing each attempt's model would need a server change.
- Update (polish round, schema v14): `release` also appends the error to `messages.attempt_errors`, sent as `attemptErrors` on each stored message, and the failure card lists those after a reload (the page's live rows win while it is open). The model per attempt is still not stored.
- Update (polish round): a thread whose message waits to go again shows a "retrying" badge (`threadMarks`); the Flow rows show an agent's state in the selected thread (`agentState(state, agent, thread)`), the roster the overall state; `status.ts` says "failed" for both `failed` and `error`; the Timeline scale is 24-hour; a task's thread is titled by the task's input on the server (`listThreads`); a long thread title clamps to two lines with a "Show full title" toggle; `App.tsx` and `model.ts` are split (`live-events.ts`, `ThreadsView`, `NeedsDrawer`, `useLayout`, `useSelection`).
- The drawer's budget meter measures the agent's running turns' cost against `max_budget_usd` (per task); it is a lower bound.
- The Metrics tab has no meter yet.
