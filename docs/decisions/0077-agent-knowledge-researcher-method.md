# 0077. The researcher follows a method drawn from the deep-research literature

- Status: accepted
- Date: 2026-12-08

## Context

The researcher ([0069](0069-agent-owned-subagents-researcher.md), [0071](0071-first-real-research-run-fixes.md)) followed Anthropic's multi-agent research post and LangChain's Open Deep Research. The human asked to shape it from a wider look at how research agents are built. We read three surveys of deep research agents, STORM, WebThinker, the MAST failure taxonomy, Chain-of-Verification, FActScore, SAFE, DeepResearch Bench and LiveResearchBench, plus the Anthropic, LangChain, OpenAI and Gemini write-ups.

A first version put the method in `knowledge/*.md` and loaded those files into every system prompt. An adversarial review of that version found it went against the Agent Skills convention (instructions loaded when used, not always) and copied rules between the lead and its workers; [0078](0078-agent-skills.md) replaces that loader with skills.

## Decision

- **The method is three skills of the researcher** ([0078](0078-agent-skills.md)): `research-method` (the lead's steps), `report-format` (the report template) and `source-quality` (searching, rating sources, the findings file), the last one preloaded into `research-worker` too. `agent.md` keeps seven short steps and tells the lead to load `research-method` at the start of a task.
- The main rules, each traced to a source in `agents/researcher/knowledge/papers/README.md`:
  - The brief is a checklist of 5–10 yes/no questions, with audience, scope and absolute dates, and holds the plan (LiveResearchBench, Anthropic).
  - Effort follows the question type; depth-first questions are split by perspective, always with a basic-facts one, researched over follow-up rounds (STORM).
  - Worker briefs have six fixed fields: objective with intent, what is known, what others cover, where to start, budget with a fallback, output path (cookbook, surveys).
  - Workers write atomic, self-contained claims with a quote and a quality rating, plus contradictions, dead ends and the queries and pages they used (FActScore, MAST).
  - The lead keeps a ledger of queries and URLs, needs two independent sources for each key claim, runs at most one targeted gap round, and has written stop rules (MAST, surveys).
  - The lead writes the report itself from a refined outline, never fills gaps from memory, and self-checks by counting problems against the checklist rather than scoring (STORM, LiveResearchBench). Reports end with "Confidence and gaps".
  - The `citation-checker` verifies before citing: atomic claims, one fetch per URL, factored verification (answer an open question from the page, then compare), labels supported / unsupported / dead link / off-topic, biased towards unsupported. It returns counts, a problem table and the cited report; the lead fixes only the flagged sentences (CoVe, FActScore, LiveResearchBench). Its `maxTurns` goes from 20 to 30.
  - The lead's fixes are re-checked once: the checker, in re-check mode, labels only the changed sentences, and the lead removes what is still unsupported, with no third round. The first real run (task `t_52a1ba07`, $1.53) rewrote 8 flagged sentences and added 3 sources that no one checked.
- **The paper notes stay in `agents/researcher/knowledge/`**, as reference for humans; nothing loads them. The PDFs are not in git (about 38 MB); `knowledge/papers/fetch.sh` downloads them.

## Consequences

- The researcher does more per task (brief checklist, ledger, verification), which costs more of its $3 budget; [0079](0079-task-budget-wrap-up.md) lets a run that hits its budget still finish with a partial report.
- The checker's verification goes through WebFetch, which answers from the page with a second model rather than returning its text, so its "deciding quote" can be a paraphrase. A raw-page tool would make the check stronger.
- Not done yet: a code check that the checker changed nothing but citation markers, and an eval set of real questions to compare versions of these prompts.
