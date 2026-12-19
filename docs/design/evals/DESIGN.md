# Evals views: design (E5a, task t_f776c92a)

## Problem

ADR 0162 §8 asks for an Evals tab on each agent and team, and for a general `/evals` view. The UX baseline (t_fc59ff8a) found:

- **S3** There is no team surface. A team is only a `.team-head` with no route.
- **S3** The agent drawer is one long scroll of 8 blocks (1.6–2 screens). An Evals section added at the end would sit two screens down.
- **S3** The drawer has about 640 px for content (full width at 390 px).
- **S2** The drawer mixes three section styles.
- **S2** Charts hide their sample size (n). Pass rates from 1–3 tasks would look like truth.
- **S2** Lists lead with raw ids instead of names.
- **S1** Excerpts show raw markdown (out of scope; see the note below).
- Demo: `/api/evals/scorecards` returns only profile errors. The page needs a "profile missing" state that is distinct from "no runs yet".

## Direction

Use **tabs in the fixed drawer head**, and the **same tile + card vocabulary everywhere**: a dimension is always "number, `x of n`, interval". It looks the same in the drawer, the heat table and the overview. Honesty about small n is built into each tile rather than added as warnings. `/evals` is a Metrics-style page with sub-tabs, not a dashboard grid.

Not picked: a single long `/evals` page with anchor links, and an Evals *section* in the drawer. Both keep the long scroll the baseline flags.

## Changes

**Shared pieces.** New files in `web/src/components/evals/`. CSS goes in `web/src/styles/evals.css`, and every new class starts with `ev-`.

- `Tabs.tsx` is a generic tab list built on the dormant `.tabs/.tab/.tab.selected` in `drawers.css:61-78`.
  - Roles: `role=tablist/tab/tabpanel` and `aria-selected`.
  - Keys: ← → move, Home/End jump. A roving `tabindex` keeps one tab in the tab order.
  - Add `.tab:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}`. The selected tab gets weight 600 and `--ink` text.
  - An optional muted `.count` follows the label.
- `DimTile.tsx` (`.ev-tile`) follows the `.mx-cell` pattern. It shows:
  - the key, and a chip `code` or `judge` when the grader isn't the scorecard;
  - the value at `--t-xl`/650;
  - a 64×22 sparkline of weekly rates;
  - an interval bar (`.ev-ci`): the Wilson low–high range in `--ev-heat-3`, with a 2 px tick at the rate;
  - a sub line `28 of 34 · 66–92%` plus dimension extras (canceled; good/mixed/bad; denials/retries).
  - **Below n 5** the value reads `2 of 3`, not a percent.
  - **n 0** shows `—` and "No ratings yet (n 0)".
  - **Uncalibrated judge**: dashed border, value in `--muted` at weight 500 with a `~` prefix, a dashed `uncalibrated` chip, a dashed grey sparkline, and the sub line `12 of 20 labels · Label` (link to the label queue filtered by rubric).
- `RateChart.tsx` is a weekly pass-rate chart. It extends `MetricsChart.tsx`'s figure, grid and tick, and measures its width with `ResizeObserver` the same way, so ticks stay 12 px at 390 px.
  - The line is `--accent` 2 px. Each point has a 6 px interval whisker at 28% opacity.
  - Points with n < 5 are hollow. An `n 5` row sits under the x ticks.
  - **Version markers** are dashed vertical `--border` lines with the 7-char sha in mono above. The legend lists `sha subject`, and each marker's `<title>` holds the subject.
  - There is a dimension `select` in the caption.
  - With fewer than 5 tasks or fewer than 2 weeks, the chart is replaced by "Not enough tasks to plot".
  - Narrow widths keep only the first, middle and last x tick (as MetricsChart does).
- `HeatTable.tsx` (`table.ev-heat`) reuses `.mx-table-wrap` / `table.mx-table`: sticky header and first column, `.num` cells.
  - Each cell shows the rate and `n 34`, with its fill bucketed: <50 → `--ev-heat-1`, 50–70 → 2, 70–80 → 3, 80–90 → 4, ≥90 → 5 (white ink).
  - n < 5: hatched, muted, `2 of 3`. n 0 or not in the profile: `—` on `--ev-none`. Uncalibrated judge: muted, dashed inner outline, `~`.
  - Team rows come first in their group, on `--sunk`.
  - A row is a link. It has a hover/focus inset accent bar and opens `/agents/<id>?tab=evals` or `/teams/<id>?tab=evals`.
  - Plugin rows carry `OriginChip` (no new props).
- `RunGrid.tsx` shows cases × trials.
  - Cells are `✓ pass` (`--ok` on `--ok-soft`), `✗ fail` (`--bad`/`--bad-soft`) and `? unknown` (`--muted` on `--ev-none`). A word always goes with the glyph.
  - Each cell is a button. It expands a sunk panel below the grid with one row per check (dimension, verdict, reason) and "Open task ›".
  - Columns: pass^k, and "Before (r_…)", which reads `same`, `fixed (was 1 of 3)` or `broke (was 3 of 3)`.
- `FailureBars.tsx` (`ul.ev-labels`) lists label, bar (`--ev-heat-4`) and count, sorted by count. The count is always printed.
- `Proposals.tsx` (`ul.ev-prop`) shows a title, an outcome chip and a why-line (evidence run, paired change). Outcome chips: `proposed` (plain), `waiting for you` (`.chip` accent), `approved`, `landed` (plain), `confirmed` (ok) and `refuted` (bad).

**Agent drawer** (`web/src/components/Drawer.tsx`, `AgentDetails.tsx`)

- Drawer head: a title row (Avatar, name, mono id, OriginChip, Close), then a second row with `Tabs`: **Overview · Activity · Memory · Evals**. The body scrolls under it.
- Overview: origin line, plugin notice, workflows, `AgentSections`, raw definition.
- Activity: `AgentActivity`. Its count is running + queued.
- Memory: `AgentMemory`. Its count is the number of notes.
- The tab goes in the URL as `?tab=evals` (route.ts `query`). Each tab keeps its own scroll position while the drawer is open.
- Evals tab (`AgentEvals.tsx`), in this order:
  1. a bar with the profile chip, "N versions in range · last scored hh:mm" and the range `.mx-range` (4 w / 8 w / All);
  2. tiles, 3 per row (2 below 700 px), in profile order;
  3. the RateChart card;
  4. an Efficiency card: 4 cells (cost per success, turns, tool calls, median time), each with its change against the previous equal range, coloured by good/bad direction and always signed;
  5. "Latest run per suite" (a table: name + kind chip, then `r_id · sha · dirty` in mono muted; pass@1 and pass^k each as a % over `x/n`; paired change; date; "All runs ›");
  6. Top failure labels;
  7. Conclusions and proposals (the latest run conclusion as a quote with a `--line` left rule, then the proposals).
- All sections use `.card` + uppercase `--t-xs` heading, the AgentSections style. Empty sections are omitted, except suites, which show the empty state below.

**Team drawer** (new)

- Route `/teams/<id>` in `web/src/route.ts`. Open it from `.team-head` on Agents (make the `h3` a link) and from team rows in the heat table.
- New `TeamDetails.tsx` uses the same Drawer head with tabs **Overview · Members · Evals**:
  - Overview: description, lead, workflows (reuse `TeamWorkflows`);
  - Members: the member list with Status;
  - Evals: the same `AgentEvals` with `team:<id>`, a 2-up tile grid (success, pass^k), and a "Collaboration, per task" card (subtasks, rework, questions to you, cost; plus depth and approvals when present).

**Nav** (`web/src/components/Nav*`, `route.ts`)

- Add **Evals** after Metrics, at `/evals`.
- Right-side count: "N to label" (muted), or nothing when 0.

**`/evals` view** (`EvalsView.tsx`, root `.evals-view`, built like `.metrics-view`)

- Controls in `.mx-controls`: `h2 Evals`, a Team `select` (All teams / each team / No team), a Source `select` (Core and plugins / Core / Plugins / each plugin) and the range. All of them live in the query string.
- Sub-tabs (the same `Tabs`) drive sub-paths:
  - **Overview** (`/evals`): 3 KPI cards (success, rating, cost per success this week). Each shows the value, the signed change vs last week with last week's value, and `x of n · interval · last week n`. When the two intervals overlap, the sub line adds "interval overlaps: no clear change", and the change is coloured only when it is clear. Below them, in an `.mx-pair`:
    - "Weakest dimensions" (the 4 lowest by interval top, n ≥ 10, each `agent · dimension`, value, sub line) next to "Latest review" (conclusions, the proposal tally, and a primary "Review proposals (N)" button when any wait);
    - the Pareto plot next to the failure taxonomy.
  - **Agents and teams** (`/evals/table`): the HeatTable plus a legend scale (0%→100% swatches and hatched "n < 5").
  - **Trends** (`/evals/trends`): RateChart for the whole system (version markers off), then one small multiple per team (same scale, 2 per row). Colour stays `--accent`: the team name is the label, so no palette is needed.
  - **Runs** (`/evals/runs`): an `mx-table` with Target (name + OriginChip), Suite (name + kind chip), pass@1, pass^k, Change, Cost, Started, and the id mono muted under the suite. Filter by the controls. Rows link to the run detail.
  - **Run detail** (`/evals/runs/<id>`): "‹ Runs", h2 `Agent · suite name`, a meta line (id, version + clean/dirty, trials, who started it, when, duration, a state chip), 5 tiles (pass@1, pass^k, change against the previous run, cost of budget, median trial), the RunGrid, and Conclusions.
  - **Labels** (`/evals/labels`):
    - Header: "N to label · M disagree", and a Rubric select.
    - A calibration strip: per rubric, `uncalibrated` (dashed chip) with "needs K more dev labels (x of 20)", or `calibrated · TPR · TNR · κ · n` (ok chip).
    - Items: disagreements first, with a 4 px `--warn` left rule and a chip "Judge pass · caller rated bad". Each has a rubric chip, the task title in bold, then `Agent · t_id · date` muted, the judge's reasoning and the caller's comment in a sunk box, and actions **Pass (P) / Fail (F) / Skip (S) / Open task ›**.
    - After a label, the item collapses to a one-line "Labelled fail … Undo" for 10 s, and focus moves to the next item.
  - **Reports** (`/evals/reports`): one list, newest first, of weekly review reports and auditor reports (title, date, author agent), plus proposals with outcome chips. A row opens the report's markdown with the existing `Markdown` component.
- **Pareto** (`ParetoPlot.tsx`): x = cost per success ($), y = success %. One point per agent with n ≥ 5 (that cut is stated in the caption). Points are coloured by team from the series palette, and plugins use `--origin`. Every point is labelled with its name. A dashed `--border` step line joins the non-dominated points (legend: "best trade-off"). Clicking or pressing Enter on a point opens the agent's Evals tab.

## States

- **Empty, no suite runs** (most agents): the scorecard tiles still show, from real tasks. The suites card says "No suite runs yet" with the case folder and the CLI command.
- **Rating n 0**: tile `—`, "No ratings yet (n 0)". Heat cell `—` on `--ev-none`.
- **Small n**: below n 5, values are written `x of n`, points are hollow, heat cells are hatched. The chart needs ≥ 5 tasks over ≥ 2 weeks, or it shows "Not enough tasks to plot" with the counts so far.
- **Profile missing**: the `errors[]` entry for this target becomes a `--warn-soft` box with `role=status`. Show the repo-relative path: strip everything up to `agents/`, `teams/` or `.agentbus/`, never the absolute path. Include Retry. On `/evals`, a single warn notice above the tabs says "3 agents can't be scored: missing profiles" with a "Show" disclosure listing them. Those rows show `—` cells with the reason in the row's `title`.
- **Loading**: `.skeleton` tiles (3) and a 140 px skeleton chart, the `.mx-skeletons` idiom.
- **Error**: `.mx-error` with `role=alert`, the message and "Try again". This replaces the drawer's `p.error`, in the Evals tab only.
- **Many**: the heat table scrolls inside `.mx-table-wrap` with a sticky header and first column. The label queue pages by 20. Failure labels show the top 5 plus a "By agent ›" link.
- **Long text**: case titles wrap; ids stay mono on their own line. Proposal titles wrap; chips don't (`white-space:nowrap`). Conclusions are clamped to 4 lines with "Show all". Markdown is rendered with `InlineCode`/`Markdown`, never raw.
- **Narrow (390 px)**:
  - drawer full width, tiles 2-up, efficiency 2-up;
  - the suite table drops the "When" column;
  - KPIs, pairs and states stack;
  - the label actions form a row under the item;
  - sub-tabs scroll horizontally (`overflow-x:auto`) with the selected tab scrolled into view.
- **Keyboard focus**:
  - Tabs follow the ARIA tab pattern, with a visible 2 px accent ring.
  - Heat rows, run grid cells and Pareto points are focusable with the same ring.
  - Label keys P/F/S act only on the focused item and are listed on the buttons.
  - Closing a drawer returns focus to the row or heading that opened it.

## Tokens

Reused: `--bg --surface --sunk --rail --ink --muted --line --border --accent(-soft, -ink) --ok(-soft) --warn(-soft) --bad(-soft) --origin(-soft)`, `--s-1…6`, `--t-xs…xl`, `--r-control`, `--r-card`, `--mono`.

New, in `tokens.css`. The page has no data scales, and the meaning colours (`--ok/--warn/--bad`) must not double as a ramp:

| Token | Light | Dark | Why |
| --- | --- | --- | --- |
| `--ev-heat-1` | #f4f6fc | #1b2030 | heat ramp, <50% |
| `--ev-heat-2` | #dfe7f9 | #212c47 | 50–70% |
| `--ev-heat-3` | #c0d0f3 | #2b3d6b | 70–80%, interval bars |
| `--ev-heat-4` | #8eaaea | #3d5596 | 80–90%, failure bars |
| `--ev-heat-5` | #3f62c4 | #86a6ff | ≥90% |
| `--ev-heat-ink-5` | #ffffff | #10162a | text on step 5 (≥ 4.5:1) |
| `--ev-none` | #efefeb | #262624 | no data / not in profile / unknown (= `--sunk` value; separate name so it can diverge) |
| `--ev-s1…s4` | #2a55c9 #b5591a #1d7a72 #a1366f | #86a6ff #f0a060 #5cc4b8 #e58ab8 | team series in the Pareto plot; always paired with a direct label |

- The ramp is one hue (accent blue), sequential, light to dark.
- Steps 1–4 carry `--ink` text, which is above 4.5:1 on each in light mode. In dark mode they carry `--ink` (#ecece6), also above 4.5:1.
- Colour never carries meaning alone: the number and n are always printed.

## Copy

- Tabs: **Overview**, **Activity**, **Memory**, **Evals**. Team: **Overview**, **Members**, **Evals**.
- Nav: **Evals**, count "**14 to label**".
- `/evals` sub-tabs: **Overview**, **Agents and teams**, **Trends**, **Runs**, **Labels**, **Reports**.
- Controls: "Team: All teams", "Source: Core and plugins", range "4 w / 8 w / All".
- Dimension names:
  - Success; Rating; Verified first try; Policy; Checks pass; Stayed in scope; Covers request; Catches seeded defect.
  - A role dimension shows its profile's name in sentence case.
- Tile sub lines: "28 of 34 · 66–92%", "6 good · 2 mixed · 1 bad · n 9", "2 canceled", "2 denials, 1 retry".
- Uncalibrated tile: chip "**uncalibrated**". Sub line "12 of 20 labels · **Label**". Tooltip: "Judge scores count as a rate only after 20 dev labels with TPR and TNR at least 0.8".
- Chart:
  - title "Pass rate by week";
  - legend "pass rate", "95% interval", "fewer than 5 tasks", "version: <sha> <subject>";
  - empty: "**Not enough tasks to plot.** The chart appears from 5 tasks over at least 2 weeks. So far: 3 tasks in 1 week."
- Efficiency: "Efficiency · vs the 8 weeks before"; "Cost per success", "Turns per task", "Tool calls per task", "Median time".
- Suites:
  - title "Latest run per suite";
  - columns "Suite · pass@1 · pass^3 · Against the run before · When";
  - "1 fixed · 0 broke · 3 same", "first run";
  - link "All runs ›";
  - empty: "**No suite runs yet.** Scores above come from <Agent>'s real tasks. To test it on fixed cases, add them in `agents/<id>/evals/regression/` and run `pnpm cli evals run <id>`."
- Card titles: "Top failure labels · N labelled tasks", "Conclusions and proposals", "Review of 14 Dec ›".
- Outcome chips: proposed / waiting for you / approved / landed / confirmed / refuted.
- Profile missing: "**Can't score <Agent>: profile "<name>" is missing.** Add `evals/profiles/<name>.md`, or change `eval_profile` in `<path>`." Button **Retry**. On `/evals`: "N agents can't be scored: missing profiles · Show".
- Error: "Couldn't load evals: <reason>." Button **Try again**.
- KPI: "Success, this week", "+4 pts vs last week (77%)", "interval overlaps: no clear change".
- Overview cards: "Weakest dimensions · lowest interval top, n ≥ 10", "Latest review", button "Review proposals (N)", "Cost per success against success · one point per agent, n ≥ 5", "best trade-off", "Failure labels, all agents", "From 46 labelled tasks across 11 agents."
- Run detail:
  - "‹ Runs";
  - "<Agent> · <suite> suite";
  - "version 3f9c2e1 (clean)", "3 trials per case", "started by eval-lead";
  - tiles "pass@1", "pass^3 (all 3 pass)", "Against r_41b0", "Cost · of $5.00 budget", "Median trial";
  - columns "Case · Trial 1… · pass^3 · Before (r_41b0)";
  - "✓ pass / ✗ fail / ? unknown", "fixed (was 1 of 3)", "broke (was 3 of 3)", "same";
  - "Open task t_… ›".
- Labels:
  - "14 to label · 3 disagree";
  - "Judge pass · caller rated bad";
  - "Judge:", "Caller:";
  - buttons **Pass** P, **Fail** F, **Skip** S;
  - "Labelled fail · Undo";
  - "needs 8 more dev labels (12 of 20)";
  - "calibrated · TPR 0.86 · TNR 0.83 · κ 0.69 · n 31";
  - empty: "**Nothing to label.** New judged tasks show up here after the next review."
- Heat legend: "Every cell shows its number; colour only repeats it. — = no tasks or not in the agent's profile. Dashed = judge not calibrated yet."

## Mockup

`runs/t_f776c92a/mockup.html` (static; eval data mocked). Screenshots in `runs/t_f776c92a/`:

- `01-drawer-evals.png`: agent drawer Evals tab, and team drawer with keyboard focus (1440)
- `02-evals-overview.png`: `/evals` overview with the heat table
- `03-run-detail.png`: run detail, cases × trials, expanded trial
- `04-label-queue.png`: label queue, disagreement first
- `05-states.png`: no runs, too few tasks, profile missing, loading, error, plugin head
- `00-full-desktop.png`, `06-drawer-390.png`, `07-full-390.png`: full page at 1440 and 390

In the static mockup the SVG charts scale down at 390 px, so their tick text gets small. The built chart measures its width (as `MetricsChart` does) so ticks stay 12 px. Check 6 below covers this.

## Acceptance checks

1. Opening any agent shows tabs **Overview · Activity · Memory · Evals** in the drawer head. Scrolling the body leaves the tabs and Close visible.
2. Tab, then ← →, moves between tabs with a visible focus ring. Home/End jump. The URL gets `?tab=evals`, and reloading reopens Evals.
3. On Evals, each dimension tile shows a value, `x of n` and an interval range (e.g. "28 of 34 · 66–92%"). No tile shows a percent without its n.
4. A dimension with n < 5 reads "2 of 3", not "67%". A dimension with n 0 shows "—" and "(n 0)".
5. A judge-graded dimension with fewer than 20 dev labels has a dashed border, greyed value with `~`, an "uncalibrated" chip, and a "Label" link that opens `/evals/labels` filtered to that rubric.
6. The pass-rate chart shows an n under each week, interval whiskers, and hollow points for weeks under 5 tasks. A dashed vertical line with a 7-char sha marks each version in range. At 390 px, tick text is still 12 px.
7. With fewer than 5 tasks or fewer than 2 weeks, the chart area reads "Not enough tasks to plot" with the counts so far.
8. "Latest run per suite" leads each row with the suite name; the run id and sha are mono and muted below it. The row shows pass@1, pass^k (each % plus x/n) and the paired change ("1 fixed · 0 broke · 3 same").
9. Proposals show an outcome chip: confirmed is green, refuted red, waiting for you accent. Each has its evidence line.
10. Clicking a team heading on Agents opens `/teams/<id>` in a drawer with **Overview · Members · Evals**. Its Evals tab shows Success, pass^k and "Collaboration, per task".
11. An agent whose profile does not load shows "Can't score <Agent>: profile "<name>" is missing." with a repo-relative path (no `/home/…`) and Retry. This state differs from "No suite runs yet".
12. The nav has **Evals** after Metrics with "N to label". `/evals` shows sub-tabs Overview, Agents and teams, Trends, Runs, Labels, Reports.
13. The Overview shows success, rating and cost per success for this week with the change vs last week. When the intervals overlap, it says "interval overlaps: no clear change" and the change is not coloured.
14. Heat table:
    - every cell prints a number and n (or "—");
    - n < 5 cells are hatched;
    - plugin rows have the violet origin chip;
    - Team and Source filters change the rows and the URL;
    - clicking or pressing Enter on a row opens that agent's (or team's) Evals tab.
15. Pareto: every point is labelled with its agent name. The caption says "n ≥ 5". Plugin points are violet.
16. Run detail shows cases × trials cells with a word (pass/fail/unknown), not colour alone. Clicking a cell lists its checks with reasons, and "Open task ›" opens the trial's task.
17. The label queue lists disagreements first, each marked "Judge pass · caller rated bad". P, F and S label the focused item. "Undo" appears for the last label.
18. While loading, skeleton tiles show. On a failed request, a red box with "Try again" shows, and retrying recovers.
19. In dark mode, heat cells and the series stay readable (text ≥ 4.5:1), and no colour is hard-coded outside `tokens.css`.
20. At 390 px: tiles are 2 per row, the drawer and `/evals` have no horizontal page scroll (tables scroll inside their wrapper), and label actions sit under each item.

## Build steps (E5b), each one commit that leaves the page working

1. **Tokens + Tabs**: add the `--ev-*` tokens and `Tabs.tsx` (ARIA, keys, focus ring). Put the agent drawer on tabs (Overview, Activity, Memory) with `?tab=`. No Evals yet. Checks 1–2.
2. **Team drawer**: `/teams/:id` route, `TeamDetails.tsx` (Overview, Members), and team headings become links. Check 10 (without Evals).
3. **Evals client + drawer Evals tab** from `GET /api/evals/scorecards`: `DimTile`, `RateChart` (version markers), efficiency, collaboration, plus the loading, error, profile-missing and empty states. Add Evals to both drawers. Checks 3–7, 10, 11, 18.
4. **`/evals` shell + Overview + Agents and teams + Trends**: nav link, controls, `HeatTable`, `ParetoPlot`. Checks 12–15.
5. **Runs and run detail** (needs the E2 `/runs` endpoints): runs table, `RunGrid`, and the "Latest run per suite" card in the drawer. Checks 8, 16.
6. **Labels + calibration** (needs E3): label queue, `POST /api/evals/labels`, calibration strip, and the uncalibrated link target. Check 17.
7. **Findings, proposals, reports** (needs E4): `FailureBars`, `Proposals`, the Reports tab, and the Overview's latest review. Check 9.

Each step also extends the demo seed with the eval data it shows.

Files touched:

- `web/src/styles/tokens.css`, new `web/src/styles/evals.css`, `web/src/styles/drawers.css` (focus ring only);
- `web/src/route.ts`, the nav component, `Drawer.tsx`, `AgentDetails.tsx`, `AgentBoard.tsx` (team head link);
- new `TeamDetails.tsx`, `web/src/components/evals/*`, `EvalsView.tsx`;
- the web API client.

## Out of scope

- Raw markdown in turn summaries (S1): a separate fix.
- Plugin-owned profiles and rubrics.
- Alerts.
- Editing cases or rubrics from the page.
- Starting a suite run from the page: CLI and agentbus only for now. This is an open question below.
- Metrics view changes.

## Open questions

- Should `/evals` have a **"Run suite"** button, or stay read-only with the CLI command shown? Recommended: read-only in E5b, because runs cost money and the eval-lead starts them.
- Should the drawer's **Overview** be the default tab when opened from the heat table? Recommended: no; the heat table opens `?tab=evals`, and everything else opens Overview.
