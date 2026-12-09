---
name: heuristic-evaluation
description: "Nielsen's ten usability heuristics with this page's examples, the 0-4 severity scale, and the rules that keep LLM findings true. Load it for an audit, a redesign baseline, feedback and coverage tasks."
---
# Heuristic evaluation

Method after Nielsen's ten heuristics and severity ratings (nngroup.com), as packaged by mastepanoski `nielsen-heuristics-audit` (MIT); triage after OneRedOak `design-review` (MIT). Evidence rules from arXiv 2507.02306, 2506.16345 and 2510.17056.

## The heuristics, with what to look for here

1. **Visibility of system status**: is it clear what is running, waiting, failed, done? Live turns, connection state, task progress, counts on **Needs you**.
2. **Match with the real world**: words the user uses (thread, task, team, agent) and not internal ids, Prolog rule names or raw JSON without explanation.
3. **User control and freedom**: stop, cancel, go back, close a drawer, undo a selection; is it clear what Stop affects?
4. **Consistency and standards**: the same thing named, coloured and placed the same in every view (an agent in the rail, the cards, the task list, the picker); platform conventions (Enter sends, Escape closes).
5. **Error prevention**: sending to the wrong agent or team, approving the wrong thing, destructive buttons next to safe ones.
6. **Recognition rather than recall**: is who an agent is, its team, its soul, its model, visible where it is chosen, or must the user remember it?
7. **Flexibility and efficiency**: keyboard paths, filters, jumping to what needs you.
8. **Aesthetic and minimalist design**: hierarchy, density, what draws the eye first; does secondary data crowd the primary?
9. **Recognize, diagnose, recover from errors**: failure reasons in plain words with a next step.
10. **Help and documentation**: empty states that explain, tooltips on terse labels, links to the guide.

## Severity

4 catastrophe (users cannot finish the task), 3 major (often fail or slow down; fix soon), 2 minor, 1 cosmetic, 0 not a usability problem. Weigh frequency, impact and persistence. Drop severity 0 from the report.

## Rules that keep findings true

- **Interact before judging**: judge flows you walked, not one screenshot.
- **Point at it**: each finding names a screenshot and an element. If you cannot point, drop it.
- **The page, not the harness**: seeded data, the sandbox URL and token, the headless browser are not findings.
- **Cross-screen pass**: after per-screen findings, compare screens: naming, colour, placement, the way back. Single-pass LLM evaluation misses about half of these.
- **No designs in findings**: a one-line direction, not a mockup. The designer designs.
- **One finding per problem**: merge the same problem seen on several screens and list the screens.

## Finding line

`S<n>` | screen and element (screenshot) | what the user experiences | heuristic number and name | direction in one line.
