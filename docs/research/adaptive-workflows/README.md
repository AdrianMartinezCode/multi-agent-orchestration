# Adaptive workflows research

Question: how should an **adaptive** workflow kind ([ADR 0118](../../decisions/0118-workflow-kinds.md)) work, where a planner looks at the task and builds a plan sized to it (one or two steps for a small fix, many steps with parallel branches and extra checks for a large feature), the plan is stored, shown, approved, run and revised?

- [report.md](report.md): web research on plan-and-execute, ReWOO, LLMCompiler, HuggingGPT, TaskWeaver, Magentic-One and Magentic-UI, LangGraph, vendor guidance (Anthropic, OpenAI, Cognition) and product planning modes (Claude Code, Devin, Cursor); researcher task `t_ab9bad0f`, $1.82, citation accuracy 88% on the first pass, with [sources.md](sources.md).

Main points, and what [ADR 0120](../../decisions/0120-adaptive-workflows.md) took from each:

- **Explicit dependencies make parallel steps possible** without another model call (LLMCompiler, HuggingGPT). Plan steps carry `depends_on`; the page groups them into stages and the lead runs a stage's ready steps at once.
- **Plans that adapt keep the plan in state and revise it at fixed points** (Magentic-One's ledgers and stall counter, the LangGraph replanner returning only the remaining steps). Plans are stored per run with every version and its reason; a revision keeps done and running steps.
- **Size the effort to the task, simplest first** (Anthropic's effort-scaling rules and token multiples, OpenAI's single-agent-first advice, Cognition on lost decisions between agents). Size classes `trivial | small | medium | large` and the planner's default to the smaller one are this repo's inference; no source gives a taxonomy.
- **Validate the plan in code before showing it** (weakly sourced: snippets of 2026 papers, and HuggingGPT's warning about unstable formats). Unknown templates or agents, duplicate ids, missing dependencies, cycles (Kahn's algorithm), too many steps, and an unchecked writing step from `review_from` on are refused, all errors at once.
- **Approval before execution is common in products; re-approval after every replan annoyed some users** (Magentic-UI study). Approval is a per-workflow policy (`always`, `above-size`, `never`), and a revision that adds no agent, no human gate and no size keeps its approval.
- **UI: a checklist grouped by dependency level, progress, a "now" line and a revision timeline** (Magentic-UI, Claude Code's todo list; no source shows a DAG view or a revision diff). The page draws stages, a progress bar, the current steps, and each version's reason with the steps it added or dropped.

Not taken yet: a progress ledger with a stall counter, per-step `max_attempts`, `inputs` references between steps, confidence scores, and promoting good plans to templates.
