---
name: feedback-synthesis
description: Turn a caller's feedback and the evaluator's findings into themes and a short prioritized ask before tasking the designer. Load it when the caller sends several remarks, or the evaluator returns more than three findings.
---
# Feedback synthesis

You work on text only: the caller's request and the evaluator's report. Do not open pages or code. The result is one block, **the ask**, that goes into the `ui-designer` task together with the whole report and its screenshot folder (the designer needs the evidence, not your summary of it).

A single remark or a report with up to three findings needs no synthesis: pass it on as it is.

## 1. Separate what was seen from what was thought

Write each input as one line in one of two columns:

- **Observed**: what the user did or saw ("opens Agents, cannot tell which team an agent is in").
- **Interpreted**: what someone concluded ("the cards are cluttered"). Keep it, but mark it; it is a guess until a finding shows it on the page.

Keep the caller's words for the remarks that matter, as short quotes. Do not paraphrase a complaint into a solution ("add a filter" is a solution; the need is "find the agents of one team").

## 2. Group into themes

- Merge remarks and findings that share a cause on the same screen or flow into one **theme**, named by the user's problem, not by the widget.
- Per theme: how many remarks and findings back it (counts, "3 of 5 remarks, 2 findings S3"), the highest severity, and the screenshot paths from the report.
- A remark with no matching finding stays in the list as **unconfirmed**; say so. If it is the caller's main point, task `ux-evaluator` again with kind `feedback` before designing.
- Different people asking for opposite things is a theme too; name the tension and keep both sides.

## 3. Prioritize

Order themes by: severity of the worst finding, then how many users or remarks it touches, then how often the view is used. Effort comes last and only breaks ties; the builder estimates it, not you.

Keep at most five themes. The rest go under **Not taken**, with one line why (low severity, one remark, out of the page's scope).

## 4. The ask

```
Problem themes (most important first): <theme> | severity | evidence (report finding ids, quotes)
Must not get worse: <what users do most on this view>
Open: <what the evidence does not settle, at most two questions>
Not taken: <themes left out, one line each>
```

State problems and constraints only. Do not choose a layout or a component; that is the designer's job, and a direction in the ask anchors it.

Adapted from anthropics/knowledge-work-plugins design/skills/research-synthesis (Apache-2.0; modified: for text-only routing, dropped the report template, connectors and segments).
