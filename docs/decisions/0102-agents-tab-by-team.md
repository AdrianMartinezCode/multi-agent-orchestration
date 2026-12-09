# 0102. The Agents tab groups agents by team

- Status: accepted
- Date: 2026-12-09

## Context

User feedback: "I don't see the agents' team distribution on the Agents tab." The tab showed every agent in one flat grid, sorted by name. The Threads rail, the **To** picker and the Tasks view already showed teams ([0096](0096-teams.md)). The fix is the first task the `ui` team ran end to end ([0101](0101-ui-quality-team.md)):

1. `ux-evaluator` reproduced the remark.
2. `ui-designer` wrote a design with 12 acceptance checks and a mockup.
3. The human approved the design.
4. `builder` built it, tests first.
5. `ux-evaluator` checked the branch in a browser. It passed 10 of the 12 checks. The other 2 (a broken agent inside a team, and no team files) have no demo data to show them; unit tests cover both.

## Decision

- The Agents tab uses the same grouping as the rail, `rosterGroups()` from `web/src/teams.ts`. Each team gets a section with a heading: the name, `team:<id>`, the lead and the number of agents, then the team's description. The lead's card comes first and carries a **lead** badge. **No team** comes last.
- A summary line under the title gives the split before any scrolling. Each entry is a button that scrolls to its section and focuses the heading, which keeps 16 px of space below the top bar.
- With `keepBroken: true`, an agent whose `agent.md` does not load stays in its team as a broken card instead of moving to **No team**. The rail and the picker keep their current behaviour.
- With no teams configured, the tab is the old single grid, with no summary and no headings.
- Styles reuse the page's existing tokens; no new colours.

## Alternatives considered

- **A team chip on each card in the flat grid.** It changes less, but a team's agents would still be spread across rows, and the split would not be visible at a glance.

## Consequences

- The tab and the rail now tell the same story about teams.
- Lead cards can be taller than the rest of their row, because the badge pushes the status onto a second line (cosmetic).
- At 390 px the top bar still overflows the page. That problem was already there and needs a fix of its own.
