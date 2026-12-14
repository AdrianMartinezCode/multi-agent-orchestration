---
name: ux-writing
description: "How to write the words of a design: button and link labels, errors, empty states, loading and confirmation text, tooltips, in the user's vocabulary, and how to lay them out in DESIGN.md's Copy section. Load it whenever the design adds or changes any text the user reads."
---
# Writing the copy

Words are part of the design: the builder ships exactly what DESIGN.md says, and the evaluator judges it. The one home for copy rules is this skill. For a rewrite of a long flow or of existing text, also read impeccable's `reference/clarify.md` (its audit and verify steps); the rules below are the short form for the Copy section.

## Before you write

- **Vocabulary first.** Take the page's own words from `docs/guides/web-page.md` and the components, not from the code: here thread, task, team, agent, **Needs you**, **Stop**, **Retry**. An id or a rule name appears only next to a readable name. A thing keeps one name everywhere (rail, card, list, picker, toast); if the design must rename one, list every place.
- **Write the text before the layout settles**, with realistic lengths: a long thread title, an agent id, "2 of 3". Then check it fits.

## By element

- **Buttons and links**: a verb plus the object when the outcome is not obvious ("Open task", "Send request", not "Submit", "OK", "Yes"). Say what happens, not the gesture. Sentence case, no final full stop. The most common action is the primary one. A destructive button names what it affects ("Stop this thread's turns"), and the confirmation repeats that name on its button.
- **Labels and placeholders**: the label says what to enter and stays visible; a placeholder is an example of the format ("Dec 8, 18:40"), never the label or an instruction.
- **Errors**: what failed, why when it is known and helps, what to do next, in that order and in the page's pattern: "Could not load metrics: <reason>" with **Try again**. No apology, no blame, no code as the main message, no promise of a cause the page cannot know. For a failed turn or task, who stopped, after how many attempts, and the next step.
- **Empty states**: say what goes here and how to get it, and tell first use from no results from a filter that hides everything ("No tasks match this filter. Show all"). "Nothing here" is a defect.
- **Loading and progress**: name the real operation ("Loading metrics…"); show progress only when it is known; never a fake percentage.
- **Confirmations and status**: confirm the outcome in the same word as the action (Retry → "Retried"); offer undo for what can be undone; routine success stays short. Status is words as well as colour: "retrying (2 of 3)", "near limit".
- **Tooltips and help**: answer the question the control raises, once; do not restate its label. A terse chip or abbreviation gets a tooltip and an accessible name.
- **Numbers, time, plurals**: units with every number ("$1.20 of $5.00", "2 running · 7 runs"); the page's time formats; plural forms written out ("1 task", "2 tasks"); no sentences built from fragments that cannot be reordered.

## Voice

Plain, direct and calm: short verbs, no filler, no jokes at an error or an approval, no marketing. The page is a tool for an operator; clear beats clever and short beats complete, as long as the next step stays.

## The Copy section of DESIGN.md

One row per new or changed text, so the builder copies it and the evaluator checks it:

| Where (screen, component) | State | Text | Note (length limit, variable, tooltip, accessible name) |
| --- | --- | --- | --- |
| Tasks, empty pane | none selected | Select a task to see its steps, cost and messages. | existing, unchanged |

List removed or renamed text too, with every place it appears. Put a line under the table with the terms you fixed ("team", not "group") when the design settles a naming question.

Adapted from owl-listener/designer-skills designer-toolkit/skills/ux-writing (MIT).
