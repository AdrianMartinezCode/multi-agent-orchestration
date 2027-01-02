# Reading list behind the researcher

Notes on the papers and engineering write-ups that shaped `agentbus/agents/researcher` (December 2026). They are reference for humans and for the next iteration of this agent, not loaded into its prompt. The distilled rules are the agent's skills, [research-method](../../skills/research-method/SKILL.md), [report-format](../../skills/report-format/SKILL.md) and [source-quality](../../skills/source-quality/SKILL.md), and the subagent prompts in [../../subagents/](../../subagents/).

The PDFs are not in git (about 38 MB): run `./fetch.sh` to download them into `pdf/`.

## Papers

| Note | What we took from it |
|---|---|
| [2506.18096 Deep Research Agents: a systematic examination and roadmap](2506.18096-deep-research-agents-roadmap.md) | Key claims need two independent sources; workers look for counter-evidence; say "not found" instead of filling from memory |
| [2508.12752 Deep Research: a survey of autonomous research agents](2508.12752-deep-research-survey.md) | Planning → question development → exploration → report pipeline; coverage and conflict check after drafting |
| [2512.02038 Deep Research: a systematic survey](2512.02038-deep-research-systematic-survey.md) | Worker brief template with stop rule and fallback; effort tied to query type; targeted gap round with "do not repeat" |
| [2402.14207 STORM](2402.14207-storm.md) | Perspectives (with a basic-facts one) and multi-round questioning; outline before writing; "improper inferential linking" is the top unsupported-sentence cause |
| [2504.21776 WebThinker](2504.21776-webthinker.md) | Follow links to primary sources, never record from a snippet; check-then-edit pass before citing |
| [2503.13657 Why do multi-agent LLM systems fail? (MAST)](2503.13657-why-multi-agent-systems-fail.md) | Written stop rules; a query/URL ledger against repetition; workers report dead ends and contradictions explicitly; goal-level verification |
| [2309.11495 Chain-of-Verification](2309.11495-chain-of-verification.md) | Factored verification: answer an open question from the page without seeing the claim, then compare |
| [2305.14251 FActScore](2305.14251-factscore.md) | Atomic, self-contained claims; checker labels with the deciding quote, the writer edits; judges over-accept |
| [2403.18802 Long-form factuality (SAFE, F1@K)](2403.18802-long-form-factuality-safe.md) | Precision alone rewards saying little: measure coverage of the brief too; few follow-up searches per claim |
| [2506.11763 DeepResearch Bench (RACE, FACT)](2506.11763-deepresearch-bench.md) | Grade against the brief's expected points, weighted by task type; citation accuracy and effective citations |
| [2510.14240 LiveResearchBench (DeepEval)](2510.14240-liveresearchbench.md) | Brief as a checklist of yes/no questions; count issues instead of 1–10 scores; E1/E2/E3 citation errors, one fetch per URL |

## Engineering write-ups

| Note | What we took from it |
|---|---|
| [Anthropic: multi-agent research system](../sources/anthropic-multi-agent-research.md) | Lead plus parallel workers; effort scaling; save the plan before delegating; separate citation pass |
| [Anthropic cookbook research prompts](../sources/anthropic-cookbook-research-prompts.md) | Worker task fields, call budgets, short broad queries, source-quality flags, citation placement |
| [LangChain Open Deep Research](../sources/langchain-open-deep-research.md) | Scope into a brief; workers compress their findings; one-pass report by one writer |
| [OpenAI and Gemini deep research](../sources/openai-gemini-deep-research.md) | Show the plan; state uncertainty in the report |

## Not adopted yet

- A code-side check that the checker changed nothing but `[n]` markers (strip markers and diff); today the lead does it by reading.
- An eval set of about 20 real questions scored by an LLM judge on checklists (accuracy, citation accuracy, coverage, source quality, efficiency).
- Drafting report sections while research is still running (WebThinker); it conflicts with one-pass writing and needs streaming findings.
