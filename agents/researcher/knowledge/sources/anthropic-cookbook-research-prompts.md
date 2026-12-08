# Anthropic research-agent prompts (claude-cookbooks)

- **Source:** https://github.com/anthropics/claude-cookbooks/tree/main/patterns/agents/prompts (research_lead_agent.md, research_subagent.md, citations_agent.md) · Anthropic · 2025 (released with the multi-agent research post)

## In short
Three production-style prompts: a lead that classifies the query and delegates, a subagent with a tool-call budget and an OODA loop, and a citations agent that adds tags without touching text. They are heuristic-heavy and give concrete numbers for subagent counts and call budgets. The lead never asks the user clarifying questions and never writes citations itself.

## Findings that matter here
- **Lead process (6 steps):** assess (concepts, entities, needed facts, time constraints, what the user values, answer form) → classify query type with reasoning → plan (consider at least 3 approaches; per step ask: splittable? perspectives? output? necessary?) → execute in parallel and update the plan → verify (reconcile conflicts by recency, consistency, source quality) → review fact list, then report.
- **Query types:** depth-first = one question from 3-5 angles/methods ("What causes obesity?"); breadth-first = independent sub-questions, enumerate, prioritise, set boundaries, plan aggregation (EU tax systems by region); straightforward = one focused lookup (Tokyo population).
- **Subagent counts:** simple 1; standard 2-3; medium 3-5; high 5-10; hard max 20. Default 3. Prefer fewer, more capable subagents; add one only for distinct value.
- **Delegation brief contents:** one core objective, output format, background and fit in the plan, key questions, suggested starting sources, reliability criteria and sources to avoid, which tools, scope boundaries, dense wording. No overlap between subagents. Foundational tasks first.
- **Lead's own work:** for straightforward queries do about half the work itself; do trivial calcs/formatting/small searches itself; otherwise coordinate, find gaps, deploy new subagents. For very hard steps, run independent subagents and compare.
- **Lead stopping:** stop spawning when returns diminish and a good-enough answer exists; if time is long or short, write the report now.
- **Lead report:** the lead writes it (never delegated), Markdown, no citations or source list (a separate agent adds them). No clarifying questions to the user. Track dates and numbers carefully.
- **Subagent budget:** simple <5 calls, medium ~5, hard ~10, very hard/multi-part up to 15. Stop at ~15 calls or ~100 sources; never exceed 20 (hard kill). (The prompt is internally inconsistent about a minimum of 5.)
- **OODA loop:** observe (what's gathered, missing, tools) → orient (pick tools/queries, update beliefs) → decide → act; reason after every result and change course if stuck.
- **Tools:** search gives snippets; fetch full pages for detail, follow-ups and any user URL. Parallel calls for independent operations. Queries under 5 words, moderately broad; broaden if sparse, narrow if abundant; never repeat a query. Internal tools take priority over web when relevant.
- **Source-quality flags:** speculation/predictions ("could", "may", projections); aggregators instead of originals; false or nameless authority, vague passive attribution; unconfirmed reports; marketing/spin; cherry-picked data. Conflicts: weigh recency, consistency, quality; if unresolved, report the conflict to the lead.
- **Subagent stop/report:** stop when done, sufficient, or diminishing returns; report densely with findings, flagged source issues and unresolved conflicts.
- **Citations agent:** cite key facts, conclusions and checkable claims; skip common knowledge and unsupported statements. Text must be identical (not even whitespace changes); output is diffed after stripping citations and rejected on any change. Cite whole claims, not fragments; citation after the period; one citation per source per sentence. Reasoning goes before the `<exact_text_with_citation>` block.

## What we adopt
- Lead prompt: the 6-step process, with explicit written classification + reasoning in `brief.md`.
- Default 3 workers; map counts to our cap: straightforward 1 (lead may do half), standard 2-3, complex 4-6.
- Worker task template with the 9 fields above (objective, format, context, key questions, start sources, sources to avoid, tools, boundaries, what siblings cover).
- Worker prompt: budget by difficulty (<5 / ~5 / ~10 / ≤15), hard stop at 15 calls; OODA loop; queries under 5 words; never repeat a query; fetch full pages before quoting.
- Worker findings: add a "Conflicts" and "Source issues" section; use the six source-quality flags as allowed values in the quality note.
- Lead stopping rule: no gap round unless a named gap blocks the answer.
- Citation-checker: deterministic diff in our code (strip `[n]`, compare to report.md) and reject/retry on mismatch; cite-after-period and one-per-source-per-sentence rules; skip common knowledge.
- Lead report contains no citations; the checker adds them (already our flow).

## What we skip, and why
- "Never ask clarifying questions": we keep up to 3 questions for vague tasks, since our callers are agents/sessions that can answer cheaply.
- 5-10+ subagents and the 20 max: our budget caps workers at 6.
- Internal-tool (Slack/Drive) subagents: the researcher has web tools only.
- The ~100 sources limit: irrelevant at our call budgets.
