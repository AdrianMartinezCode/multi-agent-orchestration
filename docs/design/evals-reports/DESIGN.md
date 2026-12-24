# E7 page part: Report behaviour and Behaviour reports

Approved by the human with one change (the warning panel, below). The mockup
(`mockup.html`, next to this file) shows the look. Its screenshots live with the
designer and are not committed.

## Problem
Epic E7 is approved and its server part is merged (ADR 0173). The page had no way to file a report and no way to read one. The evaluator's baseline asks for:
- New, needed: a "Report behaviour" action on a task, an agent and a team, with a short form that says what it costs.
- New, needed: a report list on Evals › Reports and on the agent's and team's own Evals tab.
- New, high: a closed report the human filed must be noticeable. The human gets no other notice of the verdict (ADR 0173).
- Name clash, medium: "Reports" already means weekly reviews and auditor reports.
- Safety, high: report text is written by agents and outside sessions. It must render as plain text.
- Pre-existing, not fixed here: S2 (at 390 px the Evals sub-tabs scroll sideways with no cue) and S1 (a long team name fills the drawer header at 390 px).

## Direction
One inline form and one list card, both built from parts the page already has: `.ev-card`, `.ev-chip`, the `.ev-report-row` pattern, `.btn`, `.mx-error` and `.ev-notice`. Nothing opens over a drawer. A verdict on the human's own report shows in two places until the human opens it: in **Needs you** (seen at every width) and as a highlighted "New verdict" row. "Seen" is remembered in the browser (localStorage), so the server does not change.
Not picked: a modal dialog for the form, and the Evals nav count as the notice (the page's only modal is the drawer; the nav count is hidden at 390 px and would hide "67 to label").

## Changes
**1. Report form** (`web/src/components/evals/ReportForm.tsx`, modelled on `ExplainForm.tsx`)
- Props: `target` (agent id or `team:<id>`), `targetName`, optional `taskId`, `onClose`.
- Opens **inline** under its trigger button; the trigger gets `aria-expanded`. Focus moves to the first kind radio on open. Cancel and Escape close the form and return focus to the trigger.
- About line, read-only: "About builder · task t_9f2c41a0". Target and task are prefilled, not editable.
- Kind is a radio group in two labelled groups, so the cost shows where the choice is made:
  - "Starts an investigation now, up to about $3": Bug, Bad decision, Regression.
  - "Waits for the weekly review, no cost now": Suspicious, Other.
  - No kind picked by default.
- "What happened" is a required textarea. "Expected (optional)" is a textarea.
- A note under the fields explains the other two server rules: an investigation already open takes the report, and a second report on the target within 7 days starts one.
- Submit label follows the kind: **Send and investigate** for bug, bad-decision and regression, **Send report** for the others. While sending: "Sending…", both buttons disabled.
- Posts `POST /api/evals/reports` with `{ target, kind, what, expected?, task_ids?: [taskId] }`.
- On success the form is replaced in place by a result panel (`role="status"`, left rule `--ok`) depending on `outcome`:
  - `investigating`: says an investigation started, links `report.investigation_task`, names the $3 budget.
  - `joined`: says the report joined the open investigation and links it.
  - `opened`: says it waits for the weekly review.
  - `warning` present: panel uses `--warn` / `--warn-soft`. Heading "Report recorded, but no investigation started." Body: the server's `warning` text, shown verbatim as plain text, then "It waits for the weekly review." Takes precedence over the `opened` copy. The server's text is `recorded, but its investigation did not start: <reason>` (`src/features/evals/adapters/route.ts`), and a reason that really occurs for a report the human files is `no agent eval-lead to investigate`.  - Buttons: "View report" goes to `/evals/reports` with that row expanded (`?report=<id>`). "Close" closes the panel.
- A 400 error, or any other failure, shows the server's message inside the form in `.mx-error` with `role="alert"`, above the buttons. Fields keep their text.
- An empty "What happened" is caught client-side with "Say what happened." under the field, plus `aria-invalid`. A form with no kind picked says "Pick a kind."

**2. Where the action sits**
- Task view, `TaskPanel.tsx`: a secondary button "Report behaviour" before "Open thread", on open and finished tasks. Target is the task's agent, task id prefilled. The form renders below the header, above "Asked".
- Agent and team drawer, Evals tab (`AgentEvals.tsx`, header row with the range control): secondary button "Report behaviour" before the range control. At 390 px the row wraps: button left, range right. A team's target is `team:<id>`; the About line shows the team's name. No prefilled task.
- Do not hide the action for eval-trial tasks on the client. The server answers 400 for them and the form shows that message.

**3. Report list** (`web/src/components/evals/BehaviourReports.tsx`, used twice)
- Data from `GET /api/evals/reports` (newest first, up to 50), with `?target=` in the drawer. Fetch when the view opens and on the same refresh the Evals data uses.
- Card is `.ev-card` headed "Behaviour reports". Counts line reads "6 · 1 investigating · 1 open", leaving out a zero count.
- Each report is a row in the `.ev-report-row` pattern: a button with `aria-expanded` that expands in place.
  - Line 1: status chip (fixed-width column at desktop), target name in bold (left out in the drawer), kind chip, then "what" on one line with ellipsis. "by {reporter} · {date}" on the right.
  - Line 2 by status: closed: verdict chip and summary clamped at 2 lines. investigating: "Investigation {task link} · no verdict yet". open: "Waits for the weekly review". (Line 2 sits under the row button, not inside it, so the task link is not a control inside a button.)
  - Expanded body, a `<dl>`: What happened, Expected (only if set), Tasks (links to each task id), Investigation (link, plus "closed {date time}" when closed). The full summary also shows here.
- Reporter shown as: `human` as "you", `system` as "daily check", agent ids and `external:<name>` as they are.
- Status chips: open is `.ev-chip` with a `--border` outline; investigating `--accent-soft` / `--accent`; closed `--sunk` / `--muted`.
- Verdict chips: Confirmed · high `--bad-soft` / `--bad`; Confirmed · medium `--warn-soft` / `--warn`; Confirmed · low outlined. Not reproduced, One-off and Not an agent problem: neutral outline with `--muted`. Meaning is always in the words.
- Shows 10 rows, then a "Show N more" button.
- Each row has anchor id `report-<id>`; "View report" and "Open report" go to `/evals/reports?report=<id>`, which expands that row and scrolls to it.
- **Evals › Reports** (`ReportsList.tsx`) shows the new card **first**. The existing card is renamed "Reviews and audits"; Proposals stays last.
- **Drawer Evals tab** (`AgentEvals.tsx`): the card directly under the header row, above the tiles, only when the target has at least one report. With none: no card, only the button.

**4. New verdict on your report** (`web/src/evalsSeen.ts` plus the three places below)
- Unseen = `reporter === "human"`, `status === "closed"`, id not in localStorage key `evals.seenReports` (JSON array of ids, keep last 200).
- In the list: the row gets `--accent-soft` with a 3 px `--accent` inset rule, and a "New verdict" chip (`--accent` / `--accent-ink`) before the verdict chip. Expanding the row marks it seen. The highlight stays until the view re-renders after the user leaves, so the row does not jump while being read.
- Sub-tab count: on Evals, the "Reports" sub-tab shows the unseen count in a filled `--accent` pill (`aria-label="1 new verdict"`), same count style the drawer tabs use.
- **Needs you** (`NeedsYou.tsx`): a last section "Verdicts on your reports", one item per unseen report: target, kind, verdict chip, summary (2-line clamp), buttons "Open report" (route to the row, expanded, marks seen) and "Mark read". These add to the "N need you" count, so the pill shows at every width.
- Known limit: "seen" is per browser. Server has no field and none is asked for.

**5. Rendering safety**
- `what`, `expected`, `verdict.summary`, `reporter` and `target` render as React text nodes. Never through `Markdown`, `dangerouslySetInnerHTML` or a link parser.
- Keep line breaks with `white-space: pre-wrap`; long tokens break with `overflow-wrap: anywhere`.
- Task ids become links only from `tasks[]` and `investigation_task`, never from text.

## States
- Empty, general tab: card with "**No behaviour reports yet.** When you, an agent or a session reports something wrong in an agent or a team, it shows up here."
- Empty, drawer: no card, only the button.
- Loading: card with muted "Loading reports…"; previous rows stay during a refresh.
- Load error: `.mx-error` "Couldn't load reports: {message}." with "Try again".
- Open / investigating / closed: line 2 as in §3.
- New closed (human): highlighted row, "New verdict" chip, sub-tab count, Needs you item.
- Many: 10 rows then "Show N more"; server caps at 50.
- Long text: "what" on 1 line (2 at 390 px), summary 2 lines, full text when expanded; reporter cut with ellipsis at 240 px.
- Hostile text: shown exactly as typed.
- Form: idle / invalid / sending / 400 / sent ×3 / warning.
- Narrow, 390 px: kind groups stack. Row: status chip and date on line 1, then target and kind, then "what" on 2 lines, then the verdict. Task header buttons wrap to their own line.
- Keyboard: row buttons, radios, textareas and buttons reachable in order with a visible 2 px `--accent` focus outline. Escape closes the form. Result panel and error announced (`status` / `alert`).

## Tokens
No new tokens. Reused: --surface, --sunk, --line, --border, --muted, --accent, --accent-soft, --accent-ink, --ok, --warn, --warn-soft, --bad, --bad-soft, --s-1…--s-5, --t-xs…--t-xl, --r-control, --r-card, --mono.

## Copy
- Buttons: "Report behaviour" · "Send and investigate" · "Send report" · "Sending…" · "Cancel" · "View report" · "Close" · "Show N more" · "Open report" · "Mark read" · "Try again"
- Form heading: "Report behaviour". About line: "About {target name} · task {id}"
- Legend: "Kind". Group headings: "Starts an investigation now, up to about $3" · "Waits for the weekly review, no cost now"
- Kind labels/hints: Bug "Did something wrong or broke something"; Bad decision "Chose badly: wrong agent, skipped a step"; Regression "Used to get this right"; Suspicious "Looks off, not sure yet"; Other: no hint.
- Field labels: "What happened" · "Expected (optional)"
- Note: "If {target} already has an investigation open, this report joins it at no extra cost. A second report on {target} within 7 days also starts one."
- Validation: "Say what happened." · "Pick a kind." Send error: "Couldn't send the report: {server message}."
- Results: investigating: "Report sent. An investigation started." / "Task {id} for eval-lead, budget $3. Its verdict shows up in Behaviour reports and in Needs you." · joined: "Report sent. It joined the investigation already open on {target}." / "Task {id}. No extra cost." · opened: "Report sent. It waits for the weekly review." · warning: "Report recorded, but no investigation started." / "{server warning}. It waits for the weekly review."
- Card headings: "Behaviour reports" · "Reviews and audits" (was "Reports"). Empty "Reviews and audits": "**No reviews yet.** Weekly reviews and auditor reports show up here."
- Row text: "by you" · "by daily check" · "by {reporter}" · "Waits for the weekly review" · "Investigation {id} · no verdict yet" · "New verdict"
- Expanded row labels: "What happened" · "Expected" · "Tasks" · "Investigation" · "closed {date time}"
- Kind chips: bug · bad decision · suspicious · regression · other. Status chips: open · investigating · closed.
- Verdict chips: "Confirmed · high" (or medium, low) · "Not reproduced" · "One-off" · "Not an agent problem"
- Needs you heading: "Verdicts on your reports". Sub-tab count label: "{n} new verdict(s)"

## Acceptance checks
1. On a finished task's view at 1440 px, "Report behaviour" sits left of "Open thread". Clicking it opens the form below the header with "About {agent} · task {id}", and no kind is picked.
2. The form shows Bug, Bad decision and Regression under "Starts an investigation now, up to about $3", and Suspicious and Other under "Waits for the weekly review, no cost now". Picking Bug changes the submit to "Send and investigate"; Other to "Send report".
3. Submitting with "What happened" empty shows "Say what happened." under the field and sends nothing.
4. A report on a task id the server rejects shows "Couldn't send the report: …" inside the form; typed text kept.
5. After a Bug report, the form is replaced by "Report sent. An investigation started." with a link to the investigation task. A Suspicious report on a target with no recent report shows "Report sent. It waits for the weekly review." A response with `warning` shows the warning panel.
6. On an agent's and a team's drawer Evals tab, "Report behaviour" sits left of the range control. At 390 px it is on its own row, left, range on the right, nothing overflows sideways.
7. On Evals › Reports, "Behaviour reports" is the first card; the old card is titled "Reviews and audits".
8. Each row shows status, target, kind, the start of "what happened", reporter and date. A closed row also shows the verdict and severity chip and the summary. An investigating row links to its investigation task.
9. Expanding a row shows "What happened", "Expected" (if set), links to each cited task and the investigation task.
10. A report whose text contains `<b>x</b>` or `**x**` shows those characters literally, no bold.
11. After the server closes a report filed by you: the "N need you" pill counts it; Needs you lists it under "Verdicts on your reports"; the Evals "Reports" sub-tab shows a count; the row is highlighted with "New verdict".
12. Expanding that row, or "Mark read" in Needs you, removes the count and the Needs you item, and they stay gone after a reload. Reports filed by agents, sessions or the daily check never appear in Needs you.
13. An agent with no reports shows no "Behaviour reports" card on its Evals tab. An empty general tab shows the empty text.
14. Everything above is reachable by keyboard with a visible focus ring. Escape closes the form and puts focus back on "Report behaviour".

## Scope
Out of scope: filter by status/target on the general list; a form on the general tab with a free target picker; a server-side "seen" flag; the Evals nav count; editing or withdrawing a report; fixing S1 and S2.
