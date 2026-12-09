# 0111. One status source, one place per pending item

- Status: accepted
- Date: 2026-12-09

## Context

The audit t_098c8305 of the agents page found that each component worked out status for itself and that one pending item showed up several times: a thread's retry was three red lines while the roster said idle; an approval appeared four times with a raw id and rule name; Needs you left out tasks waiting on the human; Flow and Metrics overlapped; two message boxes sat on screen at once. The design (t_cd0070fc) ranks the fixes. This ADR records branch 1 of it (items 1, 2, 5 to 9 and 14); the tasks list, failure card and phone layouts for Tasks and Database are branch 2.

## Decision

1. **`web/src/status.ts` is the only map from a state word to label, tone and icon**, for thread marks, tasks and runs. Cancelled is neutral grey ("cancelled", not "stopped" or red), retrying is warn, only a final failure is red.
2. **Needs you counts tasks.** `needsYou(state)` (in `selectors.ts`) is questions + approvals + tasks that are `input-required` and requested by `human`. The page loads those from `GET /api/tasks` and refreshes them on the events that already refresh threads. A task question is answered through the task's reply route and links to the task.
3. **Retries are one line.** `foldRetries` folds the released turns of a message into one row, "agent is retrying (2 of 3): reason", with absolute paths shortened to `…/last/two` (`format.ts`). `MAX_ATTEMPTS` is 3 on the page, as on the server.
4. **An approval is one card.** Repo and branch come from a `git push` command's arguments, "Why ask" from `rule-words.ts` (a rule-name to sentence map, falling back to the rule name), and the id, rule and full command sit behind "Full command and rule". The tool-step line is a link to the card and the "N waiting for you" pill is gone.
5. **One Details panel with tabs** Flow and Metrics (`role=tablist`, arrow keys, Hide has `aria-expanded`) replaces the Metrics button and the inline metrics under Flow.
6. **One message box.** It says "Writing in main thread to" or "Writing in A ↔ B to" and follows the subconversation in focus; the panel's own box is gone.
7. **Small fixes.** A favicon (`/favicon.svg`, served as a route), two-line title clamps with the full title in `title`, and a skip link.
8. **Refactor.** Shared `format.ts`; `routing.ts` renamed `failure-reasons.ts` (it maps model failure reasons, not routes); the old `App.tsx` split into `hooks/useWorld.ts` (load, live events), `hooks/useActions.ts` and a layout-only `App.tsx`; `model.ts` split into the reducer and `selectors.ts`.

No new colour tokens. This extends [0060](0060-thread-centred-page.md) and [0107](0107-threads-view-on-phones.md).

## Alternatives

- A timeline-first dashboard: deferred; it changes what people do most.
- Keeping the status map per component: it is what produced the disagreement.

## Consequences

- A rule's plain words must be added to `rule-words.ts` when a rule starts asking the human.
- The retry count is a constant on the page; if the server's limit changes, change `MAX_ATTEMPTS`.
- Styles: `styles.css` is now only the entry that imports twelve area files under `styles/` (each under 5 KB; `responsive.css` loads last). Every colour is a token in `styles/tokens.css`, including the avatar hues (`--hue-0` to `--hue-5`), `--on-hue` and `--scrim`; this adds the one new token family the design allowed.
- Data: the global `version` counter is now `RefreshContext` (`hooks/useFetched.ts`), bumped by `useWorld` when messages arrive. `useFetched` and the hooks in `hooks/data.ts` (`useAgent`, `useGraph`, `useModels`, `useThreadMetrics`, `useSubagentRuns`, `useConversation`) fetch again on a key change or a bump, so components no longer take a `version` prop. A malformed live-event frame is skipped, not thrown.
- Tasks keep their own per-task stream (`/api/tasks/:id/stream`) and a 3 s list poll: task events are not on the shared `/api/events` stream, so TasksView and TaskPanel cannot use it without a server change.
- Flow rows read "N messages" and a subagent row "N turns · M tool calls".
- Not done yet: `useTask`/`useTasks`/`useTable` hooks, and `App.tsx` and `model.ts` are still over 6 KB.
