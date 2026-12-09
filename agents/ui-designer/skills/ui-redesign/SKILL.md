---
name: ui-redesign
description: "The design loop for a change or a redesign: frame the problem, audit the current system, pick one direction, mock it up, critique it, hand off. Load it at the start of every design task."
---
# Designing a UI change

Method after pbakaus `impeccable` (Apache-2.0: critique → direction → polish, context in PRODUCT/DESIGN notes, no "AI slop") and Anthropic's `frontend-design` skill (Apache-2.0); accessibility after WCAG 2.2 AA.

## 1. Frame

- Who uses this view and for what, in two lines (the evaluator's report has it).
- The findings or feedback you answer, by severity. A redesign without findings starts from a baseline audit; ask the lead for one rather than designing from taste.
- What must not get worse: what users do most often on this view.

## 2. Audit the current system

From `web/src/styles.css` and `web/src/components/`, write down in a few lines: colour roles, type sizes and weights, spacing steps, radii, shadows, and the components (cards, chips, rows, drawers, buttons) and how state is shown (running, failed, needs you). Your design uses these names. Inconsistencies you find are part of the problem.

## 3. Direction

- Write two directions in one line each; pick one. Prefer the one that changes less for the same effect, unless the findings say the structure itself is wrong.
- Hierarchy first: what the eye should land on first, second, third, on each screen.
- Then layout, then type and spacing, then colour; motion last and only to explain a change of state.
- Information users need to choose (an agent's team, role, soul, model) goes where they choose, not behind a click.

## 4. Mock up

One static HTML file per design, self-contained. Use realistic content from the demo data (agent ids, team names, long thread titles), and show the hard states: empty, many items, long text, error, running, focused. Put states next to each other with a small caption each. No lorem ipsum.

## 5. Critique your mockup

Look at its screenshots and score each 1–5, fixing anything under 4 before you hand off:

- **Purpose**: does the first glance answer the finding?
- **Hierarchy**: one clear focal point per screen?
- **Consistency**: same names, colours, placement as the rest of the page?
- **Density**: is everything on screen earning its place?
- **States**: are empty, error, long, narrow handled?
- **Accessibility**: contrast at least 4.5:1 for text (3:1 for large text and UI parts), visible focus, targets at least 24 px, meaning not by colour alone.
- **Slop check**: no gradients, glass, emoji or glow added for their own sake; no generic hero sections; no new font without reason.

## 6. Hand off

DESIGN.md as `agent.md` says, with acceptance checks an evaluator can see on the page. Name files under `web/src/` the builder will touch, and the existing components to reuse. Keep it buildable in one branch.
