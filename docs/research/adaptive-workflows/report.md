# How LLM agent systems build adaptive plans, then execute and re-plan

As of December 2026. For engineers adding an "adaptive" workflow kind to a local TypeScript multi-agent orchestrator.

## Summary
The published systems split into two families. In some, a planner produces a multi-step plan that executors then run: ReWOO, LLMCompiler (which streams its task DAG to the executor), HuggingGPT and LangChain plan-and-execute.[8][4][10][7] Others keep a living plan that the orchestrator revises as it goes: Magentic-One, TaskWeaver and Magentic-UI.[1][2][3] Expressing the plan as a DAG with explicit dependencies is what enables parallelism.[4] LLMCompiler reports up to 3.7× lower latency and 6.7× lower cost than ReAct this way.[5] The most concrete re-planning mechanism found is Magentic-One's: a task ledger plus a progress ledger with a stall counter, where crossing the limit sends control back to an outer planning loop.[1] Anthropic and OpenAI both advise starting with the simplest setup.[12][13] Anthropic gives effort-scaling rules from "1 agent, 3-10 tool calls" for simple work to "more than 10 subagents" for complex research, and warns that multi-agent runs use about 15× the tokens of chat.[20] Claude Code and Magentic-UI wait for approval. Devin waits when the user asks it to or when it is unsure. Cursor builds from the edited plan when the user is ready.[15][3][17][18][19] No source gives a formal size-class taxonomy, an independent measurement of over-planning cost, or a scheme for versioning plan revisions. The recommendations below fill those gaps with labelled inference.

## Systems compared

| System | Plan shape | Parallel steps | Re-planning | Reported results |
|---|---|---|---|---|
| LangChain/LangGraph plan-and-execute | List of step strings; state keeps `plan`, `past_steps`, `response`[6] | No; the blog says execution is "restricted by serial tool calling"[7] | After execution, a replanner either answers or returns only the remaining steps[6] | not found |
| ReWOO | Full blueprint up front; each step binds one evidence variable (#E1, #E2) that later steps reference[8] | No; sequential, with DAG execution left to future work[8] | None; the plan is fixed[8] | 5× token efficiency, +4% accuracy on HotpotQA[9] |
| LLMCompiler | DAG of tasks (tool, args, dependencies, `$N` placeholders), streamed from the planner[4] | Yes; a Task Fetching Unit dispatches tasks once their dependencies resolve, with no LLM call of its own[4] | Intermediate results go back to the planner, which emits new tasks; LangChain calls this deciding step the Joiner[7] | Versus ReAct: up to 3.7× faster, up to 6.7× cheaper, about 9% more accurate[5] |
| HuggingGPT | JSON list of `{task, id, dep, args}`; `dep: [-1]` means no prerequisites; outputs referenced as `<resource>-id`[10] | Yes; tasks with no unmet dependencies run in parallel[10] | None described; the authors note plans are not guaranteed feasible and format-following is unstable[10] | not found |
| TaskWeaver | Step list refined from `init_plan` to `plan`, with inline dependency marks such as `<sequential depend on 1>`[2] | not found | ReAct-like: after each result the Planner can update the plan, ask the user, or move to the next step[2] | Merging plan steps cut one example from six calls to three[2] |
| Magentic-One | Natural-language steps, each assigned to an agent; guidance that agents need not follow exactly[1] | No parallel execution described[1] | Task ledger (facts, guesses, plan) plus progress ledger (done? looping? next agent, instruction). If the stall counter exceeds 2, the outer loop reflects, revises the plan and resets the agents[1] | 38% on GAIA test; removing the ledgers cost about 31%[1] |
| CrewAI hierarchical | A manager agent delegates by role and validates outcomes[11] | not found | Not described in the docs page read | not found |

What this means for the design: dependencies have to be explicit fields, not prose, if the executor is to run branches in parallel without calling an LLM. HuggingGPT and LLMCompiler both do this.[10][4] A fixed plan (ReWOO) is cheap but fragile: its own authors say a flawed plan built on wrong assumptions can be ineffective.[8] The systems that adapt keep the plan in state and give the orchestrator an explicit decision point after steps (LangGraph replanner, TaskWeaver Planner, Magentic-One progress ledger).[6][2][1]

## Vendor guidance and product planning modes
- **Anthropic.** "Building effective agents" describes orchestrator-workers as a central LLM that breaks down tasks, delegates them and synthesizes the results, where "subtasks aren't pre-defined, but determined by the orchestrator based on the specific input".[12] It recommends the simplest solution and adding complexity only when needed.[12] It notes that agents bring higher costs and compounding errors, and it advises showing the agent's planning steps explicitly.[12]
- **OpenAI.** The practical guide recommends maximizing a single agent first.[13] It suggests considering a split across agents when prompts accumulate complex conditional logic, or when tools overlap enough that the agent picks the wrong one.[13]
- **Cognition (Devin).** "Don't build multi-agents" argues for a single-threaded linear agent by default and full shared traces, because actions carry implicit decisions that conflict across agents.[14] It concedes that very large tasks can overflow one context.[14]
- **Claude Code.** Plan mode researches and proposes changes before any edit.[15] The user can approve, approve with manual review of edits, or keep planning, and can edit the plan directly (Ctrl+G).[15] In the Agent SDK, progress is tracked as todo items moving through `pending` → `in_progress` → `completed`, or `deleted`, each with an `activeForm` label for the item in progress.[16] TodoWrite is being superseded by TaskCreate/TaskUpdate tools.[16]
- **Devin.** The Interactive Planner (release notes, March 2025) shows a plan within seconds and proceeds after 30 seconds unless the user clicks "Wait for my approval".[17] Devin 2.1 instead waits for approval only "when it is unsure about its plan", reporting green/yellow/red confidence.[18] Cognition says green tasks reach a merged PR at twice the rate of red ones; this is vendor-reported with no method shown.[18]
- **Cursor.** Plan Mode researches the codebase and asks clarifying questions.[19] It then writes a Markdown plan with file paths, code references and to-dos that the user can edit before building from it.[19]

## Assessing complexity and choosing plan size
Anthropic's multi-agent research system builds effort-scaling rules into its prompts: simple fact-finding uses 1 agent with 3-10 tool calls, and complex research may use more than 10 subagents with clearly divided responsibilities.[20] The cost side is quantified in the same post: agents use about 4× the tokens of chat and multi-agent systems about 15×.[20] Multi-agent is therefore justified only when the value of the task is high enough.[20] The same post says domains with heavy shared context or interdependence, including most coding, fit multi-agent poorly today.[20] Devin 2.1's confidence score is the only risk signal found that a product actually uses to gate behavior: low confidence triggers clarifying questions and an approval wait.[18]

No source gives formal size classes (S/M/L), a risk-signal taxonomy, or an independent measurement of the cost of over-planning. The evidence on over-planning is indirect: the token multiples above, Anthropic's and OpenAI's "simplest first" guidance, and Cognition's point that splitting work across agents loses implicit decisions. This suggests a planner should default to the smallest plan and justify each added step, branch or reviewer.

## Plan representation and validation
The structured formats found are HuggingGPT's `{task, id, dep, args}` with output placeholders, and LLMCompiler's tasks with tool, args, dependency list and `$N` references.[10][4] LangGraph's tutorial uses a plain `steps: List[str]` with a `Response | Plan` replanner output; that schema comes from a third-party reproduction because the official page could not be read.[6] Magentic-UI uses steps with a title, details and an assigned agent.[3] None of these sources includes acceptance criteria per step; adding them is a recommendation here, not an observed practice.

No source read in full describes pre-run plan validation; see "Confidence and gaps" for unverified leads. The HuggingGPT authors' warning that format-following instability can break the workflow supports validating before execution.[10]

## Human approval of plans
Claude Code offers approve, approve with edit review, or keep planning.[15] Cursor lets the user edit the plan and its to-dos, then build.[19] Devin either uses a timed auto-proceed or a confidence-gated wait.[17][18] Magentic-UI starts executing only after "Accept", and a mid-run replan goes back to planning mode and needs approval again.[3] Magentic-UI also gates individual actions by irreversibility (always, maybe, never), with an LLM judge for "maybe".[3] In LangGraph, the mechanism is `interrupt()`: it pauses the graph using a checkpointer and a thread ID and resumes with `Command(resume=...)`.[21] Because the node re-runs from its start on resume, side effects must come after the interrupt or be idempotent.[21] In Magentic-UI's user study (12 participants), users valued co-planning. Some found re-approval after a plan change excessive and wanted clearer status summaries.[3]

## Re-planning triggers and revisions
Observed triggers:
- **End of the plan or of a step:** the LangGraph replanner and the TaskWeaver Planner act after results arrive.[6][2]
- **Stall or loop:** Magentic-One's progress ledger asks whether the team is looping, and a stall counter above 2 forces an outer-loop replan.[1]
- **Orchestrator judgment:** Magentic-UI's orchestrator can decide mid-run that replanning is needed.[3]
- **Budget or time:** Magentic-One ends a run at a configurable limit such as 25 minutes.[1]
- **Step-level retries (related mechanism):** TaskWeaver's Code Generator retries up to three times with the errors fed back.[2]

How revisions are versioned and shown was not found in any source. Magentic-UI can, however, turn an execution trace into a reusable saved plan in an editable gallery, retrieved later by vector search.[3]

## UI patterns for dynamic plans
The patterns found are:
- an editable step list with an Accept button and a progress bar of completed steps (Magentic-UI)[3];
- a todo checklist showing the active item's `activeForm` text (Claude Code)[16];
- an editable Markdown plan file with to-dos (Cursor)[19];
- confidence badges (Devin)[18];
- a plan gallery of saved plans (Magentic-UI)[3].

No primary source showing a DAG view or a revision-diff UI for agent plans was found.

## Recommendations for a markdown + stored-JSON design
These are inferences from the findings above, not observed practice unless stated.

1. **Triage first, cheaply.** Have the planner output a `size` (e.g. `trivial | small | medium | large`), a `risk` list (touches auth/data/migrations, unclear requirements, many files) and a `confidence`, then pick the plan template from them. Map `trivial` to builder only, `small` to builder plus reviewer, and `medium`/`large` to scout, architect, parallel builders, reviewer and ux-evaluator. Require a one-line justification for every step beyond the minimum. This follows Anthropic's effort-scaling rules and the "simplest first" guidance from Anthropic and OpenAI.
2. **Plan JSON (stored as `plan.v<N>.json` next to the run).** Use top-level fields `id`, `version`, `parent_version`, `reason_for_revision`, `size`, `risk`, `budget` (max steps, tokens or USD, wall-clock) and `steps[]`. Give each step `id`, `template` (a name from the markdown step library), `agent`, `title`, `instructions`, `depends_on: string[]`, `inputs` (references such as `{{steps.s2.output}}`, like LLMCompiler's `$N` or HuggingGPT's `<resource>-id`), `acceptance_criteria: string[]`, `gate: none | human | reviewer`, `max_attempts` and `status`. Explicit `depends_on` lets the executor run ready branches in parallel without an LLM call, as LLMCompiler's Task Fetching Unit does.[4]
3. **Step templates as markdown.** Keep each template (`templates/review.md`, `templates/build.md`, …) with frontmatter declaring its default agent, required inputs and default gate. The planner may only reference existing templates, which makes "unknown template/agent" a checkable error.
4. **Validate deterministically before showing the plan.** Check the JSON schema, that IDs are unique, that every `depends_on` exists, that there are no cycles (Kahn's algorithm), that each agent and template exists, that input references point to upstream steps, that every build step has a downstream review step when `size ≥ medium`, and that step count and estimated cost fit the budget. Return the errors to the planner for at most 2 repair attempts. These checks are a design proposal; the review rule is a project policy.
5. **Approval.** Show the plan, approve it, and store `approved_version`. Execution only ever runs an approved version. Allow edits before approval. Because some Magentic-UI users found re-approval after a plan change excessive[3], auto-approve revisions that only retry or reorder pending steps within budget. Require re-approval when a revision adds agents, adds human gates, raises the budget, or touches risk-flagged areas.
6. **Execution loop with a progress ledger.** After each step, have the lead update a small ledger: `{done, progressing, stall_count, next_steps, notes}`. Trigger a replan when a step exhausts `max_attempts`, when `stall_count > 2` (Magentic-One's threshold)[1], when a reviewer rejects the work twice, when a step reports new facts that invalidate later steps, or when spend passes about 80% of budget. Replans keep completed steps immutable and only rewrite pending ones, as LangGraph's replanner returns only the remaining steps.[6]
7. **Versioning.** Never mutate an approved plan in place. Write `plan.v<N+1>.json` with `parent_version` and `reason_for_revision`, plus an event log (`events.jsonl`: step started/finished/failed, replan, approval). The UI diffs consecutive versions by step `id`.
8. **UI.** Default to a checklist grouped by dependency level, with status, agent and `activeForm`-style "now doing" text, plus a progress bar. Add a toggle for a DAG view when the plan has parallel branches. Add a ledger panel (facts, stall count, budget used) and a revision timeline with the reason for each version and a step-level diff. Add a short status summary at the top for users returning to a run, which Magentic-UI users asked for.[3]
9. **Promote good plans to templates.** Save successful executed plans as reusable workflow templates, as Magentic-UI's plan gallery does.[3]

## Where sources disagree
- **Multi-agent value.** Anthropic reports multi-agent beating a single agent on breadth-first research, at about 15× tokens.[20] Cognition calls multi-agent collaboration fragile in 2025.[14] Anthropic itself says coding and shared-context tasks fit multi-agent poorly, so the two positions reconcile by domain.[20] For a coding orchestrator, this favors few sequential builders and parallelism mainly for independent investigation or review.
- **Devin approval policy.** Devin first used a 30-second auto-proceed (March 2025), then switched to waiting only when confidence is low (Devin 2.1).[17][18] The newer design is the confidence-gated one.
- **LLMCompiler headline speedup.** The paper says 3.7×; LangChain's blog says 3.6×.[5][7] This report uses the paper's figure.

## Confidence and gaps
- System comparison (plan shapes, parallelism, Magentic-One ledgers): high. It rests on the primary papers, though fetches returned summaries, so the quotes are approximate.
- Sizing guidance: medium. The numbers come from a single vendor (Anthropic) and the direction is corroborated by OpenAI and Cognition.
- Plan validation: not established. Search snippets of several 2026 arXiv papers (2604.11378, 2609.11231, 2610.25089, 2604.13092) appear to describe checks such as acyclicity via Kahn's algorithm or DFS, rejection of duplicate or unknown dependencies, and repair loops. None of these were read in full, and the 2604.13092 abstract, which the citation checker opened, mentions only "static graph validation", so treat them as unverified leads.
- Not found:
  - formal complexity/size classes or risk taxonomies;
  - independent measurement of over-planning cost;
  - plan revision versioning or diff UIs;
  - DAG-view UIs for agent plans;
  - the LLMCompiler Joiner output format;
  - CrewAI `planning=True` behavior and replanning;
  - a verified Cursor approval step (the blog says "build directly from your plan when ready").
- Single-source claims:
  - Anthropic's effort-scaling and token multiples;
  - Magentic-One's 31% ablation and stall threshold;
  - Devin's 2× merged-PR claim (vendor, no method shown);
  - the LangGraph state schema (third-party reproduction).

## Sources
1. https://arxiv.org/html/2411.04468
2. https://arxiv.org/html/2311.17541
3. https://arxiv.org/html/2507.22358v1
4. https://arxiv.org/html/2312.04511v3
5. https://arxiv.org/abs/2312.04511
6. https://snikt.net/blog/2024/10/14/langgraph-adding-plan-and-execute-planner/
7. https://www.langchain.com/blog/planning-agents
8. https://arxiv.org/html/2305.18323
9. https://arxiv.org/abs/2305.18323
10. https://arxiv.org/html/2303.17580
11. https://docs.crewai.com/en/learn/hierarchical-process
12. https://www.anthropic.com/research/building-effective-agents
13. https://openai.com/business/guides-and-resources/a-practical-guide-to-building-ai-agents/
14. https://cognition.com/blog/dont-build-multi-agents
15. https://code.claude.com/docs/en/permission-modes.md
16. https://code.claude.com/docs/en/agent-sdk/todo-tracking
17. https://docs.devin.ai/release-notes/2025
18. https://cognition.com/blog/devin-2-1
19. https://cursor.com/blog/plan-mode
20. https://www.anthropic.com/engineering/multi-agent-research-system
21. https://docs.langchain.com/oss/python/langgraph/interrupts
