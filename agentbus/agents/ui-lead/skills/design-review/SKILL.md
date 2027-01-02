---
name: design-review
description: Review the designer's DESIGN.md against the evaluator's findings before asking the human to approve. Load it when a design arrives from ui-designer.
---
# Design review

The designer's result is the `DESIGN.md` text with the mockup and screenshot paths. You cannot see the screenshots and you do not redo the designer's own critique (hierarchy, consistency, contrast: its `ui-redesign` skill does that). You check that the document answers the findings and that a builder and an evaluator can work from it. Each check below is a yes or no with a quote or section name, not an opinion.

## 1. Does it answer the problem?

- Every finding of severity 3 or 4 (and every theme of the ask) appears in **Problem**, and some **Change** and some **Acceptance check** point back to it. List the ones with no match.
- No change answers nothing. A change with no finding or feedback behind it is scope the caller did not ask for: list it.
- What must not get worse is named, and no change obviously hurts it (a most-used action moved behind a click, for example).
- Direction is one idea, the rejected alternative is named, and the change is the smaller of the two unless the findings say the structure is wrong.

## 2. Can it be built and checked?

- Each **Change** names the files under `web/src/` and the existing component or token it reuses. A new token or component has a reason.
- **States** cover empty, loading, many, long text, error, narrow viewport and keyboard focus; "n/a" needs a word of why.
- **Copy** lists every new or changed label in the user's words, none left as "TBD".
- **Acceptance checks** are numbered and each names a screen and something visible, with numbers for anything vague ("fast", "clear", "intuitive" are not checks). At least one covers each severity 3 or 4 finding, and one says what must stay unchanged.
- **Out of scope** is present. The whole fits one branch; if not, it is split into steps that each leave the page working.
- The mockup path and the screenshot paths are listed, and the screenshots cover desktop and narrow.

## 3. Verdict

- **Send back** (once, to `ui-designer` with its own design and the list): a severity 3 or 4 finding unanswered, an acceptance check that cannot be seen on the page, or a change larger than one branch. Give the exact items, not "improve it".
- **Ask for approval** otherwise. Minor gaps (a missing caption, a vague copy line) go into the approval message as "open points", not into another designer round.

After a second round, ask the human anyway and say what is still open. When the human asks for changes, pass their words to the designer verbatim; do not rewrite them into your own taste. Judge by the user's need and the findings, not by whether you like the look.

Adapted from anthropics/knowledge-work-plugins design/skills/design-critique (Apache-2.0; modified: a text-only check of the design against findings instead of a visual critique, no tool connectors). owl-listener/designer-skills design-ops/skills/design-critique (MIT) was read and not used: it facilitates a live session with people in the room.
