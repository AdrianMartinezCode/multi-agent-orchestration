# 0105. The top bar fits on phones

- Status: accepted
- Date: 2026-12-09

## Context

`ux-evaluator` ([0101](0101-ui-quality-team.md)) found, checking the Agents tab at 390x844, that the top bar (title, four view tabs, **Needs you N**, connection state) was 663 px wide. The whole page scrolled sideways and **Database** and **Needs you** started off-screen. [0102](0102-agents-tab-by-team.md) recorded it as a known problem.

## Decision

Below 700 px wide:

- The title "Orchestration" is visually hidden. The `h1` stays for screen readers.
- **Needs you** shows only its count badge. The words stay in the button's accessible name ("Needs you 2"), and a tooltip reads "Needs you: 2 waiting".
- The connection state shows only its dot. The word stays inside the `role="status"` element, and a tooltip names it.
- View tabs and the bar use tighter padding (8 px tabs, 8 px gaps, 12 px sides).
- The views list may scroll sideways inside the bar (`min-width: 0`, `overflow-x: auto`), so with larger text the tabs scroll instead of the page.

At 390 px the bar now fits with about 30 px to spare. From 700 px up nothing changes.

## Alternatives considered

- **A menu button for the views.** It hides the views behind a click, and four short labels fit without one.
- **A shorter visible title.** It saves less space than hiding it. The title repeats the browser tab and adds nothing on a phone.

## Consequences

- On phones a sighted user sees a bare count for **Needs you**. It is outlined and turns blue when something waits, and it keeps its place at the right of the bar.
- The Threads view still scrolls sideways at 390 px, because the rail and thread columns are wider than the screen. That is a separate problem.
