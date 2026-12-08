# 0074. Agents read `knowledge/*.md`; the researcher follows a method drawn from the literature

- Status: accepted
- Date: 2026-12-08

## Context

The researcher ([0069](0069-agent-owned-subagents-researcher.md), [0071](0071-first-real-research-run-fixes.md)) followed Anthropic's multi-agent research post and LangChain's Open Deep Research. The human asked to shape it from a wider look at how research agents are built. We read three surveys of deep research agents, STORM, WebThinker, the MAST failure taxonomy, Chain-of-Verification, FActScore, SAFE, DeepResearch Bench and LiveResearchBench, plus the Anthropic, LangChain, OpenAI and Gemini write-ups. Notes on each are in `agents/researcher/knowledge/papers/`.

The architecture has always listed `knowledge/` in an agent's folder, but nothing read it, so a method written there would not reach the agent.

## Decision

- **An agent's `knowledge/*.md` files (top level only) go into its system message** under `## Knowledge`, after its prompt and before its memory, in file-name order, read fresh on every load like `agent.md`. Subfolders are reference material that is not loaded. This applies to native and Claude agents alike; a resumed Claude session keeps the prompt it started with ([0029](0029-resumed-session-prompt-updates.md)). Subagents do not get it: their files stay self-contained.
- **The researcher's method lives in `knowledge/method.md` and `knowledge/report-format.md`**; `agent.md` keeps the seven steps short and points at them. The main changes, each traced to a source in `knowledge/papers/README.md`:
  - The brief is a checklist of 5–10 yes/no questions, with audience, scope and absolute dates, and holds the plan (LiveResearchBench, Anthropic).
  - Effort follows the question type; depth-first questions are split by perspective, always with a basic-facts one, researched over follow-up rounds (STORM).
  - Worker briefs have six fixed fields: objective with intent, what is known, what others cover, where to start, budget with a fallback, output path (cookbook, surveys).
  - Workers write atomic, self-contained claims with a quote and a quality rating, plus contradictions, dead ends and the queries and pages they used (FActScore, MAST).
  - The lead keeps a ledger of queries and URLs, needs two independent sources for each key claim, runs at most one targeted gap round, and has written stop rules (MAST, surveys).
  - The lead writes the report itself from a refined outline, never fills gaps from memory, and self-checks by counting problems against the checklist rather than scoring (STORM, LiveResearchBench). Reports end with "Confidence and gaps".
  - The `citation-checker` verifies before citing: atomic claims, one fetch per URL, factored verification (answer an open question from the page, then compare), labels supported / unsupported / dead link / off-topic, biased towards unsupported. It returns counts, a problem table and the cited report; the lead fixes only the flagged sentences (CoVe, FActScore, LiveResearchBench). Its `maxTurns` goes from 20 to 30.
- **The PDFs are not in git** (about 38 MB); `knowledge/papers/fetch.sh` downloads them.

## Consequences

- Any agent can be given reference text by dropping a markdown file into its `knowledge/`, at the cost of prompt length on every turn; keep those files short.
- The researcher does more per task (brief checklist, ledger, verification), which costs more of its $3 budget; the first real runs will show whether the budget or the step counts need tuning.
- Not done yet: a code check that the checker changed nothing but citation markers, and an eval set of real questions.
