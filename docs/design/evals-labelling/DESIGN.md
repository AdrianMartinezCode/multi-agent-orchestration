# Evals › Labels with automatic labelling (epic L4, task t_3b2a5170)

Status: approved, with the caller's changes included (first version: task t_39cd9ef6). This folder, `runs/t_3b2a5170/`, is the complete final set.

Target path: `docs/design/evals-labelling/`. The builder copies this file, `mockup.html` and the PNGs there from `runs/t_3b2a5170/`.

## Problem

Source: the caller's feature request (plan `docs/plan/evals-labelling/README.md`, API in `docs/plan/evals-labelling/L2-spec.md`). This is a feature, not a fix for evaluator findings, so no severities.

- Today's page (`00-today.png`) assumes the human labels everything. It shows "70 to label" and one flat list of cards with Pass/Fail/Skip.
- With `eval-labeller` doing the work, each item is in one of 5 states. What needs the human must come first, and hundreds of labelled items must not bury it.
- An item the agent could not decide is where the human most needs its evidence.
- Two task links per item (the labelling task and the judged task) must not be confused.
- A judge calibrated on agent labels must never look human-checked.
- The switch spends money, so the cap shows before it turns on.

Must not get worse: today's P/F/S keys, the 10-second Undo, no label lost on close, the Rubric select and the calibration strip.

## Direction

Keep one Labels page and make **state the main axis**. A segmented state filter with counts replaces the title. Under "All", the sections run in API order. Items that need the human (needs you, failed) are full cards like today's. Working, queued and labelled items are one-line rows. A "Why" disclosure holds the agent's evidence, on labelled rows and on needs-you cards alike. A **labeller bar** above the filter holds the switch, today's spend and the limits.

Not picked: separate sub-tabs ("Inbox" and "History"). That hides queued and working items one click away, and it adds a second level of tabs under Evals.

## Changes

All CSS goes in `web/src/styles/evals.css` under the `ev-` prefix. No new tokens.

1. **`LabelQueue.tsx`**: rewrite the data source to `GET /api/evals/labelling?state=…&limit=…`.
   - Keep: `UNDO_MS`, `pending`, the flush on `pagehide`/`visibilitychange`/unmount, `send()` to `POST /api/evals/labels`, the `onKey` P/F/S logic, focus moving to the next item, and the Rubric select (`.mx-scope`).
   - Split the render into the new components below.
   - Drop the "to label · disagree" `h3`. The page heading becomes a visually hidden `h3 Labels`.
2. **`LabellerBar.tsx`** (new, `section.ev-lb-bar`, `aria-label="Automatic labelling"`):
   - a `button role="switch" aria-checked` labelled "Automatic labelling", with "On" or "Off" beside it (track `--ok` when on, `--border` when off);
   - "Today **$0.42** of $5.00" and a 120×6 meter (`--accent` fill, `--warn` at 100%), with `role="meter"`;
   - "2 at once · up to $1.00 per item";
   - a ghost "Change limits" button.
   - **Turning it on** opens an inline confirm box (`--accent-soft`, 4 px `--accent` left rule). Its primary button names the cap: "Turn on, up to $5.00 a day". Cancel returns focus to the switch.
   - **Turning it off** happens at once, with no confirm, because it saves money.
   - "Change limits" opens an inline form: At once (select 1–4), Per item ($), Per day ($), Save limits / Cancel. Each sends `PUT /api/evals/labelling/settings`.
3. **`StateFilter.tsx`** (new): a segmented control on the `.mx-range` pattern.
   - Items: All, Needs you, Failed, Working, Queued, Labelled, each with its count in bold. The Needs you count is in `--accent` and the Failed count in `--bad` when not 0.
   - These are links that write `?state=` into the route query (as Rubric does), with `aria-current="page"` on the current one.
   - At 390 px they form a 3×2 grid.
4. **`NeedsYouCard`** (extracted from today's `li.ev-qitem`): the same card, with a 4 px left rule in `--accent` for needs you and `--bad` for failed.
   - Head chips:
     - "Agent unsure" or "Held out" (accent chip, for needs you);
     - "Failed after N tries" (bad chip), with the `error` on its own line in `--bad`;
     - then today's disagreement chip "Judge fail · caller rated good" (`ev-chip warn`), the rubric chip, the agent name, and the task id · "judged 22 Dec, 23:33".
   - A sunk box with aligned rows **Labeller / Judge / Caller**. The Labeller row shows the agent's `unsure` and its rationale, or for held-out items "Not given to the agent: this item belongs to a held-out run."
   - **Evidence**: when `evidence` is not empty, `WhyDisclosure` (item 6) sits between the sunk box and the actions, closed at first. Its summary is "Why unsure · 3 pieces of evidence". The box holds the evidence list and the rubric sha. It leaves out the rationale and the task links, because the card already shows both. With no evidence (held out, failed, or unsure without any) there is no disclosure.
   - Actions: Pass P, Fail F, Skip S. On the right are two links that always carry the id: "Judged task t_… ›" and "Labelling task t_… ›". Held-out items have only the first.
5. **`LabelRow`** (new, `li.ev-lrow`): a grid with three columns: a 118 px state cell, the main text, and the side cell.
   - **Working**: an accent dot and "Working", then rubric, agent, task id, and "since 13:29 · 4 min" (plus "· second try" when `attempts` > 1). The side cell has two links, "Judged task t_… ›" (`taskId`) then "Live task t_… ›" (`labelTaskId`), and Pass/Fail. When the row is too narrow for one line, the "since" text wraps; the links and buttons stay on one line.
   - **Queued**: a hollow dot and "Queued", then rubric, agent, task id · judged date. The side cell has "Judged task t_… ›" and Pass/Fail. When the switch is off, the state cell reads "Waiting".
   - **Labelled**: a pill "✓ pass" (`--ok` on `--ok-soft`) or "✗ fail" (`--bad` on `--bad-soft`), then rubric, agent, task id, and who gave it:
     - "by **eval-labeller** · 13:21";
     - "by **you** · replaced eval-labeller's fail · 12:58"; for an item the agent was unsure about, just "by **you** · 12:58", because no label was replaced;
     - "from **amart**'s rating · 11:04" for `feedback:<who>`.
     - Then "Judge pass · Caller rated good". When the judge's verdict differs from the label, it becomes a warn chip "Judge said pass", and the row gets a 4 px inset `--warn` left rule (today's disagreement rule).
     - The side cell has the cost in mono ("—" for human and feedback labels) and Pass/Fail.
     - Under it, `WhyDisclosure` with the rationale, the evidence and a footer with the links.
     - **Task links on the row** (agreed after approval): every labelled row (agent, human and rating labels) shows "Judged task t_X ›" on the row itself, with or without a "Why". When `labelTaskId` is set, "Labelling task t_Y ›" is reachable too: in the "Why" footer, or on the row when there is no "Why". The footer does not repeat "Judged task".
6. **`WhyDisclosure`** (new, `details.ev-why`), shared by labelled rows and needs-you cards:
   - Summary, by case:
     - "Why fail · 3 pieces of evidence" on an agent's label;
     - "Why unsure · 3 pieces of evidence" on a needs-you card;
     - "Why eval-labeller said fail" after a human override;
     - "Why eval-labeller was unsure" after the human labels an unsure item.
   - One piece reads "1 piece of evidence".
   - Evidence list, one row per piece, with the source at the left (260 px) and the quote beside it in a blockquote with a `--border` left rule:
     - step: "Step 12 of t_… ›" links to the step;
     - file: `path:line` in mono;
     - result: "Result".
   - Footer: on rows, "Labelling task t_… ›" and "Judged task t_… ›"; then, in muted text, the model and the rubric sha. The model shows only when `label.model` is set, so unsure items and human labels show just the sha.
7. **Sections**: an uppercase `--t-xs` heading with its count.
   - Needs you and Failed: all items, paged by 20 as today.
   - Working: "2 of 2 at once".
   - Queued: "· next when a slot frees up", or "· waiting: automatic labelling is off. Turn it on, or label them yourself.", or "· waiting: today's cap is reached."
   - Under "All", Queued and Labelled show only their first 5, then "Show all 30 queued" / "Show all 412 labelled". That button switches the filter.
   - Under one state, the list pages by 50 with "Show 50 more · 362 left".
8. **`CalibrationStrip.tsx`**: add provenance after the chip.
   - `basis "human"`: today's ok chip, plus "31 labels by you".
   - `basis "mixed"`: the ok chip, plus "31 labels by you · 6 by eval-labeller".
   - `basis "agent"`: never green. A plain outlined chip (`ev-chip plain`, new class: `--line` border, `--muted` text) reads "calibrated on agent labels · TPR … · n 22", plus "0 by you · 22 by eval-labeller".
   - When `agentModels` includes the row's `judgeModel`: a warn chip "labeller on the judge's model", with the tooltip "The labeller and the judge run on claude-sonnet-5-5, so blind spots they share look like agreement."
   - Apply the same rule to the uncalibrated tile and heat cells elsewhere: an agent-basis judge keeps the `~`/muted look (approved by the caller). `judgeCalibrated()` in `web/src/evals.ts` gets a `basis` argument, and only `human` or `mixed` counts as calibrated for the green chip.
9. **Nav** (the nav component, `EvalsView.tsx` tab count): the count becomes `counts.needs_human + counts.failed`. The wording stays "**N to label**", and it now means what needs the human. The Labels sub-tab shows the same number. `onWaiting` reports that sum minus items labelled in this session.
10. **Live updates**: refetch the current state's list and counts on the same live signal that drives the sidebar's "Live · updated hh:mm" (as other views do). A refetch must never:
    - move focus;
    - close an open "Why" disclosure;
    - re-sort an item that has focus or a pending Undo (it stays where it is until focus leaves or the Undo window ends);
    - drop a waiting label.
    - A visually hidden `role="status"` line announces only changes to Needs you, e.g. "1 more item needs you."
11. **API client** (`web/src/api.ts`, `web/src/evals.ts`): add types and calls for the labelling list (state, rubric, limit, offset or cursor as the spec defines it), `putLabellingSettings()`, and the new calibration fields.

Build order, each step leaves the page working:

1. Client, types and `CalibrationStrip` provenance (checks 12–13).
2. The labelling list with StateFilter, cards, rows and WhyDisclosure, Undo and keys (checks 1–9, 14–19, 21).
3. LabellerBar with confirm and limits (checks 10–11).
4. Nav count and live refresh (checks 17, 20).

Check 22 applies to every step.

## States

- **Empty, all done** (judged items exist, nothing needs you): under "Needs you": "**Nothing needs you.** eval-labeller labels new judged tasks as they arrive; anything it can't decide shows up here." Other sections still show.
- **Empty, no judged items**: "**Nothing to label yet.** Items appear here after the judge reviews a finished task." The bar still shows.
- **Empty, filtered state with 0**: "No failed items." (the same pattern for each state).
- **No evidence**: no "Why" disclosure on the card, and no "0 pieces of evidence".
- **Loading**: the bar as a 56 px skeleton plus 3 row skeletons (`.mx-skeletons` idiom).
- **API error**: the existing `ErrorBox` reads "Couldn't load labels: <reason>." with **Try again**. On a refetch error with data already shown, keep the data and show a small warn line "Couldn't refresh: <reason>. Showing data from 13:33."
- **Settings error**: inline under the bar: "Couldn't change the setting: <reason>." The switch returns to its previous state.
- **Label not saved**: today's `ev-qitem-error`: "Couldn't save the label: <reason>. Try Pass or Fail again."
- **Switch off**: queued rows read "Waiting" and the section says why. Working rows still finish.
- **Cap reached**: a warn note under the bar: "**Today's cap is reached.** The 26 queued items wait until tomorrow, or until you raise the cap." The meter is full in `--warn`.
- **Many (hundreds)**: "All" caps Queued and Labelled at 5 each. One-state views page by 50 (`limit=50`, then offset). The needs-you cards page by 20.
- **Long text**: rationale and evidence quotes wrap (`overflow-wrap:anywhere`). File paths wrap in the evidence's source column (260 px, full width at 390). The judge's reason in the sunk box wraps. Chips don't wrap, except calibration chips at 390.
- **Narrow (390 px)**:
  - the bar's parts stack;
  - the filter is a 3×2 grid;
  - rows become one column (state, main, then side); a working row's two links stack above Pass/Fail;
  - card links drop under the buttons;
  - each piece of evidence stacks its source above its quote;
  - no horizontal page scroll.
- **Keyboard focus**:
  - Cards and rows are `tabindex=0`, with a 2 px `--accent` ring at a 2 px offset.
  - P and F act on any focused card or row whose item has no pending Undo. S works on cards only.
  - The switch toggles with Space or Enter. The confirm box takes focus on its primary button, and Esc cancels back to the switch.
  - The "Why" summary opens with Enter or Space. On a card it comes before Pass in the tab order.
  - The filter links are in the tab order.
  - After Pass/Fail, focus goes to the next item that needs a decision, as today.

## Tokens

Reused:
- colours: `--surface --sunk --bg --ink --muted --line --border --accent --accent-soft --accent-ink --ok --ok-soft --warn --warn-soft --bad --bad-soft`;
- spacing and type: `--s-1…6`, `--t-xs…xl`;
- shape and type family: `--r-control`, `--r-card`, `--mono`.

No new tokens. The meaning colours keep their roles: accent = needs you (the page's "needs you" tone), bad = failed, warn = judge disagreement and cap reached, ok = pass and human-basis calibration.

## Copy

- Bar: "Automatic labelling" On/Off; "Today $0.42 of $5.00"; "2 at once · up to $1.00 per item"; "Change limits".
- Confirm: "**Turn on automatic labelling?** eval-labeller starts on the 30 queued items, 2 at once, up to $1.00 each. It stops for the day at **$5.00**." Buttons: **Turn on, up to $5.00 a day** · Cancel · Change limits.
- Limits: "Limits", "At once", "Per item ($)", "Per day ($)", **Save limits**, Cancel.
- Cap: "**Today's cap is reached.** The 26 queued items wait until tomorrow, or until you raise the cap."
- Filter: All · Needs you · Failed · Working · Queued · Labelled (each with its count). `aria-label="Show items by state"`.
- Sections:
  - "Needs you 3", "Failed 1", "Working · 2 of 2 at once";
  - "Queued 30 · next when a slot frees up" / "· waiting: automatic labelling is off. Turn it on, or label them yourself." / "· waiting: today's cap is reached.";
  - "Labelled · latest 5 of 412";
  - "Show all 30 queued", "Show all 412 labelled", "Show 50 more · 362 left".
- Cards: "Agent unsure", "Held out", "Failed after 2 tries"; rows "Labeller", "Judge", "Caller"; "Not given to the agent: this item belongs to a held-out run."; "Why unsure · 3 pieces of evidence"; "Judged task t_… ›", "Labelling task t_… ›".
- Rows:
  - "Working", "since 13:29 · 4 min", "second try", "Judged task t_… ›", "Live task t_… ›";
  - "Queued" / "Waiting", "Judged task t_… ›";
  - "by eval-labeller", "by you", "by you · replaced eval-labeller's fail", "from amart's rating";
  - "Judge said pass", "Judge pass · Caller rated good".
- Why: "Why fail · 3 pieces of evidence" ("1 piece of evidence"), "Why unsure · …", "Why eval-labeller said fail · …", "Why eval-labeller was unsure · …", "Step 12 of t_… ›", "Result", "claude-opus-5-5 · rubric a1b2c3d" or "rubric a1b2c3d".
- Undo line: "✗ fail · Labelled by you · Architect t_dc0db105 · **Undo**". When it replaces an agent label: "Labelled pass by you · replaces eval-labeller's fail · **Undo**".
- Calibration: "31 labels by you · 6 by eval-labeller", "calibrated on agent labels · TPR 0.90 · TNR 0.85 · n 22", "labeller on the judge's model" (title: "The labeller and the judge run on <model>, so blind spots they share look like agreement.").
- Nav: "**3 to label**" (needs you + failed). Its accessible name: "Evals, 3 items to label".
- Accessible names (the "›" is `aria-hidden`):
  - Pass button on a row: "Pass t_e8f1a2b3 (overall)", and likewise for Fail;
  - links on cards and labelled rows: "Judged task t_e8f1a2b3", "Labelling task t_6b0c1d2e";
  - links on a working row: "Judged task t_5e1f0c77", "Live task t_a3b8d0e2";
  - link on a queued or waiting row: "Judged task t_0a7e33f1";
  - "Why" summary: the visible text plus a visually hidden item, "Why unsure · 3 pieces of evidence, t_bb3faec1 (overall)";
  - switch: "Automatic labelling".
- Empty, error and live strings: as in States.

## Mockup

- `runs/t_3b2a5170/mockup.html` (static, inline CSS and data). Sections: 1 main "All", switch on; 2 switch off with the confirm; 3 cap reached and limits; 4 one state, nav count, empty, loading and error states. Two "Why" boxes (the unsure card and the first labelled row) are drawn open to show their content; on the page they start closed.
- `runs/t_3b2a5170/00-today.png`: today's page, for reference. Taken again from this repo's demo, so its count (70) differs by one from the first version's picture.
- `runs/t_3b2a5170/01-desktop.png`: the full mockup at 1280.
- `runs/t_3b2a5170/02-phone-390.png`: the full mockup at 390.
- `runs/t_3b2a5170/03-phone-390-top.png`: the bar, filter and calibration at 390.
- `runs/t_3b2a5170/04-phone-390-unsure.png`: the unsure card with its evidence at 390.
- `runs/t_3b2a5170/05-phone-390-working.png`: the working rows with both links at 390.

## Acceptance checks

1. The demo sandbox's Labels page shows at least one item in each state: Needs you (one "Agent unsure" with evidence, one "Held out"), Failed, Working, Queued and Labelled.
2. The state filter shows All, Needs you, Failed, Working, Queued and Labelled with counts equal to the API's `counts`. Choosing one sets `?state=` in the URL, reloading keeps it, and the current one has `aria-current="page"`.
3. Under "All", Needs you and Failed come first, then Working, Queued and Labelled. Queued and Labelled show at most 5 rows each, with "Show all N …".
4. A working row shows the item, "since hh:mm · N min", and two links side by side: "Judged task t_X ›" opens the judged task and "Live task t_Y ›" opens the labelling task. A queued or waiting row shows "Judged task t_X ›" with the id, and it opens that task. No link on the page reads "Judged task ›" without an id.
5. A labelled row shows ✓ pass or ✗ fail as a word, who gave it (eval-labeller, you, or someone's rating), the judge's verdict, the caller's rating and the cost. "Why …" opens the rationale and the evidence quotes on the page.
6. Each card, and each agent-labelled row once its "Why" is open, shows "Judged task t_X ›" and "Labelling task t_Y ›" with different ids, and each opens its own task. Held-out cards show only the first. Every labelled row, whoever labelled it, shows "Judged task t_X ›" outside the "Why".
7. When the judge's verdict differs from the label, the row has a warn left rule and the chip "Judge said <verdict>".
8. Pass or Fail on any card or row collapses it to "Labelled … · Undo" for 10 s. Undo restores it. With the page closed inside 10 s, the label still arrives (keepalive).
9. After you override an agent's label, the row reads "by you · replaced eval-labeller's <verdict>" and its "Why eval-labeller said <verdict>" still opens the agent's rationale and evidence. After you label an unsure item, the row reads "by you" and has "Why eval-labeller was unsure" when there was evidence.
10. With the switch off, queued rows read "Waiting" and the section says "automatic labelling is off". Turning it on opens a confirm box that names the daily cap. Nothing turns on until **Turn on, up to $X a day** is pressed. Cancel and Esc return focus to the switch.
11. The bar shows "Today $spent of $cap" and a meter. At the cap, the meter is full and a note says queued items wait until tomorrow. Saving limits sends the PUT and the bar updates.
12. In the calibration strip, a judge whose labels all come from the agent never has the green chip. It reads "calibrated on agent labels" and "0 by you · N by eval-labeller". Mixed rows show both counts.
13. When the labeller's model equals the judge's model, the row shows "labeller on the judge's model".
14. Tab reaches the switch, the filter, the Rubric select, each card and row, its buttons, its links and the "Why" disclosure, each with a visible 2 px accent ring. P/F/S act only on the focused item.
15. Screen reader: the switch is announced as "Automatic labelling, switch, on/off". Pass/Fail buttons on rows include the task id and rubric. Links are named "Judged task t_…", "Live task t_…" and "Labelling task t_…". Each "Why" summary's name includes its task id and rubric. The filter is a navigation named "Show items by state".
16. With 400+ labelled items, the Labelled filter loads 50 at a time with "Show 50 more · N left". Scrolling never puts labelled items above Needs you under "All".
17. While labelling runs, rows move between states without a reload. The focused item and items waiting for Undo do not jump, and an open "Why" stays open. When Needs you grows, a polite status announces it.
18. Loading shows skeletons. An API error shows "Couldn't load labels: …" with **Try again**, which recovers.
19. At 390 px the page has no horizontal scroll, the filter is a 3×2 grid, and the actions sit under each item. A working row's two links and an open "Why" box fit without cutting text.
20. The nav's Evals count reads "N to label", where N = needs you + failed. It does not count queued or working items.
21. A "Needs you" card whose agent submitted evidence shows "Why unsure · N pieces of evidence", closed at first, where N is the number of pieces. Opening it lists each piece as on a labelled row: its source (a step link, a file path with line, or "Result") and its quote. A card with no evidence, such as a held-out one, shows no "Why".
22. `pnpm check` and the evals browser tests pass, with new tests for checks 2, 4, 6, 8, 10, 12 and 21.

## API gaps

None block the build. The caller confirms that items 1–5 are now in the API spec:

1. `startedAt` on working items, for "since 13:29".
2. `offset` or a cursor on `GET /api/evals/labelling`, for "Show 50 more".
3. The `rubric` filter, with `counts` per rubric.
4. The agent's verdict, rationale, evidence and `labelTaskId` are kept after a human override.
5. A human label wins over a later submit by the labeller.

The evidence on unsure cards needs no new field: the spec already stores the rationale and evidence of an `unsure`, and `evidence` is on every item.

Optional, not in the spec, and the design works without them:

- `today.resetsAt`, to say "until 00:00 UTC" instead of "until tomorrow".
- `title` of the judged task. Today's page shows only the agent.

## Out of scope

- The labeller's own scorecards and benchmark results (L3).
- Editing the rubric, or the labeller's prompt or model, from the page.
- A Retry button for failed items (the caller agreed): the human labels them by hand.
- Other Evals sub-tabs, except the calibration provenance rule in `judgeCalibrated()`.
