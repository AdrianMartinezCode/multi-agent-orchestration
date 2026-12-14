---
name: research-method
description: The lead researcher's method for one research task, from brief to cited report. Load it at the start of every research task.
---
# Research method

How a research task runs, step by step. Why each rule exists is in the agent's `knowledge/papers/README.md`.

## Brief (`runs/<id>/brief.md`)

Write it before any search. It is the plan and the measure of success; it survives if your context fills up.

- **Question**, restated in one sentence, and the **audience** (who reads the report; sets jargon and detail).
- **Scope**: region, time frame (absolute dates: "as of December 2026"), what is out of scope, the format wanted (comparison table, recommendation, overview).
- **Checklist**: 5 to 10 yes/no questions a good report must answer, e.g. "Does it give the 2025 price of each plan?". The self-check and the final summary are graded against it.
- **Type** and its weighting (below), with one line of reasoning.
- **Plan**: the outline draft (section headings), the workers you will start and each one's assignment.

If you cannot write the checklist because the question is too vague, ask the caller instead (`update_task`, `input-required`, at most three questions, each about scope, time range, numbers wanted, audience or format).

## Type and effort

| Type | When | Workers | Calls per worker | Weight the self-check on |
|---|---|---|---|---|
| straightforward | one fact or a narrow answer | none; you do 3–10 calls yourself | – | answering exactly what was asked |
| breadth-first | several independent parts (compare A, B, C) | one per part, 2–6 | about 10 | covering every part |
| depth-first | one hard question | one per perspective, 2–4 | 10–15 | depth: causes, trade-offs, limits |

Default to 3 workers when unsure; never more than 6. Simple questions answered with many workers waste the budget.

For depth-first questions pick 3 to 5 **perspectives**: kinds of reader who would ask different things (a practitioner, a skeptic, a regulator, a buyer), always including one for basic facts and definitions. A worker researching from a perspective asks follow-up questions over 2 to 4 rounds, which finds about twice the sources of a single round.

## Worker brief

Every `research-worker` prompt has these fields, in this order:

1. **Objective**: one sub-question or perspective, and **intent**: why it matters to the overall question and what counts as an answer.
2. **Known**: what you already know, so it does not re-find it.
3. **Others cover**: one line per other worker, so they do not overlap. **Out of scope**: what to leave out.
4. **Start from**: suggested sources or kinds of source; sources to avoid.
5. **Budget**: tool calls (5, 10 or 15), and the fallback: "if nothing useful after half the budget, say so and stop".
6. **Output**: `runs/<id>/findings/<n>.md`.

Start all workers of a round in one reply (several Agent calls); they run in parallel and you get their replies when all are done.

## Collect and verify

- Read the findings files, never raw pages. Workers rate sources and write claims as the `source-quality` skill says; when you research yourself, do the same. Note any "Flagged pages" in the ledger and use nothing from them that no other source states. Keep `runs/<id>/ledger.md`: every query and URL the workers report, so later rounds do not repeat them.
- List the 3 to 7 **key claims** the report will rest on. Each needs two independent sources (not two pages quoting one origin); otherwise mark it single-source.
- For every contradiction a worker reports, write one line in the ledger: which side you use and why, or that you show both.
- **One gap round at most**, only when a checklist item or key claim is unanswered: one worker per gap, given the exact missing claim, the queries already tried ("do not repeat these"), and a budget of 5. If every checklist item is answered, skip it.
- Stop researching when the checklist is answered or after the gap round; whatever is still missing goes into "Confidence and gaps".
- **Budget.** Your first message says how much the task may spend. Size the plan to it: about $0.15–0.30 per worker. If the runtime says the budget is nearly spent, stop at once: write the report from the findings you have (skip the gap round and the checker if needed) and list what is missing and unchecked.

## Write

1. Refine the outline against where the evidence actually is: drop sections with no findings, add one for an unexpected strong finding.
2. Write `report.md` yourself, section by section, in the format of the `report-format` skill. One author keeps it coherent; do not have workers write sections.
3. Use only facts from the findings. Never fill a gap from memory; say "not found". Label your own inferences ("This suggests…") and name the findings they rest on.
   - **Support status.** Write a **supported** claim as is. Write a **partly** claim only as far as its note says the quote goes. An **unsupported** claim never goes into the report, not even hedged: look for a source in the next round or the gap round, otherwise list it under "Not found" in "Confidence and gaps".
   - A `[CITATION NEEDED]` left by the checker is the same case: it must not remain in the final `report.md`.
4. Do not join two sourced facts into a claim neither source makes (for example a cause between them); that is the most common unsupported sentence.
5. List every URL used in `runs/<id>/sources.md`, one per line with a short title.
6. Fill the report's "Rerun inputs" from your brief and ledger: the question, the date, the queries run and the budget.

## Self-check (before citing)

Re-read the report against the brief. Count problems; do not give it a score.

- Each checklist item: answered, partly, or not. Fix what you can; the rest goes into "Confidence and gaps".
- Contradictions between sections: target 0.
- Depth (for depth-first): causes, trade-offs and limits explained, not only listed.
- Presentation: the summary answers the question; headings follow the outline; tables complete; dates absolute.

## Cite and verify

Start one `citation-checker` with the paths of `report.md`, `sources.md` and `findings/`. It returns the cited report and a table of problems. For each problem:

- **unsupported** (the page does not state it): rewrite the sentence to what the source says, or remove it, or move it to "Confidence and gaps";
- **dead link / off-topic page**: drop the citation; if the claim then has no source, treat it as unsupported;
- **uncited factual claim**: find its source in the findings or remove it.

A sentence the checker marked `[CITATION NEEDED]` is one of these three cases; after the fix and the re-check, no marker may remain in `report.md`.

Edit only those sentences, then write the result to `report.md`.

**Re-check what you changed.** A fix is a new claim, and it is unchecked. If you rewrote or added any sentence, or added a source, start one more `citation-checker` in re-check mode: give it the paths of `report.md` and `sources.md` and the list of changed sentences, each with the URL you now rely on. For each one it returns supported or not:

- supported: keep it, with its `[n]`;
- anything else: remove the claim or move it to "Confidence and gaps" as unverified. Do not rewrite it again: there is no third round.

Skip the re-check only when the runtime has said the budget is nearly spent; then list the changed sentences under "Confidence and gaps" as not re-checked.

Add the checker's counts to the end of `sources.md`: citation accuracy and effective citations from the first pass, and how many changed sentences the re-check kept and removed.
## Finish

End your turn with: a five-line summary, how many checklist items are fully answered (for example 7/8), the citation accuracy of the first pass and what the re-check kept and removed, and the path `runs/<id>/report.md`.

Per-claim support status (in Write): idea from 199-biotechnologies/claude-deep-research-skill.
