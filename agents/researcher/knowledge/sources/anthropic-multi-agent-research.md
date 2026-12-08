# How we built our multi-agent research system

- **Source:** https://www.anthropic.com/engineering/multi-agent-research-system · Anthropic (Hadfield, Zhang, Lien, Scholz, Fox, Ford) · 2025-06-13

## In short
Claude's Research feature is an orchestrator-worker system: an Opus lead plans, saves the plan to memory, spawns Sonnet subagents that search in parallel, and a CitationAgent attaches sources at the end. It beat single-agent Opus by 90.2% on their internal eval, mostly because it spends more tokens across separate context windows. The post lists eight prompt principles, effort-scaling rules, a small-sample LLM-judge eval, and production lessons about long-running stateful agents.

## Findings that matter here
- Token usage explains 80% of BrowseComp variance; tokens + tool-call count + model explain 95%. Model upgrade beat doubling tokens.
- Cost: agents ~4x chat tokens, multi-agent ~15x. Worth it only for high-value, parallelisable, context-exceeding tasks; poor fit for interdependent work.
- Lead saves its plan to memory because context past 200k tokens is truncated.
- Prompt principles:
  1. Think like your agents: simulate prompts/tools and watch step by step (found: continuing after enough results, verbose queries, wrong tools).
  2. Teach the lead to delegate: each subagent gets objective, output format, tool/source guidance, clear boundaries. Vague tasks caused duplicate work (two subagents both on 2025 supply chains).
  3. Scale effort to complexity (below).
  4. Tool design matters: inspect tools first, match tool to intent, prefer specialised tools; distinct purpose and description per tool.
  5. Let agents improve themselves: a tool-testing agent rewrote bad tool descriptions, 40% faster task completion afterwards.
  6. Start wide, then narrow: short broad queries first; agents default to long specific queries that return little.
  7. Guide thinking: lead uses extended thinking to plan, pick tools, set subagent count and roles; subagents use interleaved thinking after each tool result to judge quality and gaps.
  8. Parallelise: lead spawns 3-5 subagents at once, subagents run 3+ tools in parallel; up to 90% less time.
- Prompts favour heuristics over rigid rules, plus guardrails against runaway behaviour.
- Effort scaling: simple fact-finding = 1 agent, 3-10 calls; direct comparisons = 2-4 subagents, 10-15 calls each; complex = 10+ subagents with divided responsibilities. Early failure: 50 subagents for simple queries.
- Evaluation:
  - Judge outcomes, not a fixed path.
  - Start with ~20 real queries; early changes have big effects, small samples suffice.
  - LLM judge, one call, rubric: factual accuracy, citation accuracy, completeness, source quality, tool efficiency; output 0.0-1.0 score plus pass/fail. Most consistent with humans.
  - Human testers caught agents preferring SEO content farms over academic PDFs and good blogs; fixed with source-quality heuristics.
  - Small lead changes shift subagent behaviour unpredictably.
- Production:
  - Errors compound in long stateful runs: resume from checkpoints, not restart; let the model adapt to tool failure plus deterministic retries.
  - Trace decisions and interaction structure (not content) to debug non-deterministic runs.
  - Rainbow deploys, since runs are always mid-flight.
  - Synchronous batches block on the slowest subagent; async is harder (coordination, state, error propagation).
  - Long runs: summarise finished phases into external memory; spawn fresh subagents with clean handoffs.
  - Subagents write large outputs to a filesystem and pass lightweight references to the lead, avoiding the "game of telephone".

## What we adopt
- Lead writes the plan (query type, subagent count, per-worker task) into `brief.md` before spawning, so it survives context pressure and is inspectable.
- Every worker task carries objective, output format, suggested sources/tools, explicit scope boundaries and what other workers cover (to stop overlap).
- Effort table in the lead prompt: straightforward 1 worker 3-10 calls; comparison 2-4 workers 10-15 calls; cap at our 6.
- Worker prompt: start with short broad queries, then narrow; think after each tool result about quality and gaps; run independent searches in parallel.
- Workers keep writing `findings/<n>.md` and the lead reads files (already our design; keep it).
- Source-quality heuristics in the worker prompt: prefer primary/academic/official over SEO aggregators.
- Eval: ~20 real questions, single LLM-judge call with the 5-criterion rubric, 0-1 score + pass/fail; store per run.
- Record per-run tool-call counts and tokens on the task events to watch effort scaling.

## What we skip, and why
- 10+ subagents for complex queries: $3 budget and 2 concurrent runs cap us at 6 workers.
- Async subagent coordination: the synchronous batch plus one gap round is simpler and enough.
- Rainbow deploys and self-rewriting tool descriptions: overkill for a local single-user system.
