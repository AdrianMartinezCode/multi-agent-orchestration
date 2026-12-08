# Open Deep Research

- **Source:** https://www.langchain.com/blog/open-deep-research (moved from blog.langchain.com) and https://github.com/langchain-ai/open_deep_research · LangChain · 2025-07-16 (repo archived 2026-08-21)

## In short
An open-source deep research agent in three phases: scope (clarify, then write a research brief), research (a supervisor delegates sub-topics to sub-agents), and write (one LLM call produces the report). Sub-agents compress their own findings before handing them up, so the supervisor never sees raw pages. Earlier versions that wrote sections in parallel produced disjointed reports, which led to one-pass writing.

## Findings that matter here
- **Scope, two steps:** a chat model asks the user for context only if needed; then the conversation (clarifications, examples) is condensed into a research brief.
- The brief is the "north star for success", referenced by research and writing; it also keeps chat history out of later context.
- **Supervisor:** decides if the brief splits into independent sub-topics; delegates; spawns more sub-agents if findings leave gaps; stops when findings suffice. Prompted with heuristics on when to parallelise vs a single thread, so simple requests stay quick.
- **Sub-agent compression:** each sub-agent runs a tool loop, then one extra LLM call writes a detailed, cited answer, dropping raw scraped pages, failed tool calls and irrelevant material before the supervisor reads it.
- **One-pass writing:** parallel section writers were uncoordinated and produced disjointed reports; writing once after all research fixed it.
- **Lessons:** "Multi-agents are hard to coordinate", so use them only for the parallelisable research step, not for writing. Context isolation matters: a single agent comparing three AI labs filled its context with every topic's tool output and went shallower on each.
- **Repo config:** separate models per role (summarisation small model; research, compression and report larger), plus limits on concurrent research units, supervisor iterations and tool calls per researcher, and a flag to allow clarification.
- **Eval (README):** Deep Research Bench, 100 tasks, RACE score judged by an LLM against expert reports: defaults 0.4309 for ~$46; Claude Sonnet 4 as researcher 0.4401 for ~$187; GPT-5 0.4943 (most tokens). Full bench costs ~$20-100+. Scores are relative, not absolute.
- A legacy plan-and-execute workflow (human-approved plan, sequential section writing with reflection) scored lower than the supervisor design.

## What we adopt
- Keep `brief.md` as the north star: the lead re-reads it before the gap round and before writing; the report checks itself against the brief's questions.
- Clarify only when needed (already our 3-question rule), and fold the answers into the brief so the original chat isn't needed later.
- Worker ends with an explicit compression step: rewrite its notes into clean `findings/<n>.md` (claims + URL + quote), dropping failed fetches and off-topic material.
- Lead reads only findings files, never raw pages.
- Keep one-pass report writing by the lead; never split report writing across workers.
- Gap round only when findings leave a named gap against the brief.
- Consider a cheaper model (Haiku) for compression-like steps only if cost becomes a problem.
- Later eval option: a handful of Deep Research Bench tasks with a RACE-style judge against reference reports.

## What we skip, and why
- LangGraph and its config system: we have our own loop and Agent SDK.
- Running the full 100-task bench: cost and time not justified now.
- Separate summarisation model on every fetched page: WebFetch already summarises pages.
- Human-approved plan from the legacy workflow: it scored lower, and our callers are mostly agents.
