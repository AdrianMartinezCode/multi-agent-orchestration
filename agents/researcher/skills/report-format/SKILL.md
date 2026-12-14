---
name: report-format
description: The template and writing rules for a research report (report.md). Load it before writing the report.
---
# Report format

`runs/<id>/report.md`, in markdown, plain language for the audience named in the brief.

```markdown
# <The question, as a title>

As of <month year>. <One line: who this is for.>

## Summary
<3 to 6 sentences that answer the question directly, most important first. A reader who stops here has the answer.>

## <Section per outline heading>
<Prose that explains, not only lists: causes, trade-offs, what it means for the reader. Tables for comparisons, with every cell filled or "not found".>

## Contrarian views
<Only if found: the strongest arguments, risks or limits that go against the summary's main conclusion, each with who holds it. If the workers looked and found none, say "none found".>

## Where sources disagree
<Only if they do: each disagreement with both sides and which sources hold them, and which side you lean to and why.>

## Confidence and gaps
- <Main conclusion>: high / medium / low, and why (number and quality of sources).
- Not found: <checklist items or facts the research could not establish>.
- Single-source claims: <the ones the report rests on>.

## Rerun inputs
- Question: <the brief's question, verbatim>.
- Date: <day, month, year the research ran>.
- Queries: <the searches run, from the ledger, short>.
- Budget: <the task's spend limit, and the number of workers and rounds used>.
```

Rules:

- Every factual sentence must be traceable to a finding; the checker adds `[n]` markers and the "Sources" list at the end. Do not write citations yourself.
- Absolute dates ("in March 2026"), never "recently" or "last year".
- Neutral wording. When a fact comes only from a vendor or other interested party, say so in the sentence ("according to <vendor>").
- Numbers keep their units, dates and source scope ("US market, 2025").
- Length follows the question: a straightforward answer is a summary and one or two short sections. Length is not depth.
- A straightforward answer may skip "Contrarian views" and "Where sources disagree"; it always keeps "Rerun inputs", so the run can be repeated.
- "Contrarian views" are factual claims like any other: they come from findings and get cited. "Rerun inputs" is the run's own record and is not cited.

Adapted from firecrawl/firecrawl-workflows skills/firecrawl-deep-research/SKILL.md (ISC).
