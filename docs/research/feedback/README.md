# Feedback on agent results

Research for [ADR 0126](../../decisions/0126-feedback-on-task-results.md), December 2026. The question: how should people who hand this system tasks (outside Claude sessions over agentbus, the human on the page) say how a result went, and how should that feedback change agents' memory or the system itself without opening a path for bad or hostile feedback?

## 1. What real systems store

| System | Target | Value | Text | Source | Upsert |
| --- | --- | --- | --- | --- | --- |
| [LangSmith](https://docs.langchain.com/langsmith/feedback-data-format) | run id (any child run) | `key` + `score` or categorical `value` | `comment`, `correction` | `feedback_source.type`: api, app, evaluator | by id |
| [Langfuse](https://langfuse.com/docs/evaluation/evaluation-methods/data-model) | one of trace, observation, session, dataset run | numeric, categorical, boolean, text; optional schema (`configId`) | `comment` | ANNOTATION, API, EVAL | client id is an idempotency key |
| [Arize Phoenix](https://arize.com/docs/phoenix/tracing/how-to-tracing/feedback-and-annotations/capture-feedback) | span | `label`, `score` | `explanation` | HUMAN, LLM, CODE, AGENT | same name overwrites; `identifier` per author |
| [Braintrust](https://www.braintrust.dev/docs/api-reference/logs/feedback-for-project-logs-events) | span id | `scores` | `comment`, `expected` | metadata | by span |
| [W&B Weave](https://docs.coreweave.com/weave/guides/tracking/feedback) | call id | reaction, note (1024 chars), custom JSON | note | — | — |

The common shape: a target id the client got back with the result; a rating or score; a fixed set of labels so feedback can be counted; a free comment; an optional correction or expected result; who gave it and whether a person or a model judged; one record per author and target that can be updated. OpenTelemetry's GenAI conventions have no user-feedback event, only an experimental `gen_ai.evaluation.result` ([semconv](https://opentelemetry.io/docs/specs/semconv/gen-ai/gen-ai-events/)). Braintrust notes a typical failure: a wrong id silently creates a new trace instead of attaching ([kb](https://braintrust.dev/docs/kb/scores-added-via-api-not-displaying-in-ui)), so the server must reject unknown targets.

## 2. Feedback into memory

- **ExpeL** keeps natural-language insights edited with ADD, EDIT, UPVOTE, DOWNVOTE; an insight starts at importance 2 and is dropped at 0, which the paper says keeps bad trajectories from misleading it ([arXiv 2308.10144](https://arxiv.org/html/2308.10144v3)).
- **Mem0** compares each new fact with similar memories and picks ADD, UPDATE, DELETE or NOOP ([arXiv 2504.19413](https://arxiv.org/html/2504.19413v1)).
- **LangMem** calls prompts that evolve from feedback "procedural memory", separates hot-path from background writes, and scopes memories by namespace ([guide](https://langchain-ai.github.io/langmem/concepts/conceptual_guide/)).
- **Anthropic's memory tool** guidance: strip sensitive data, cap sizes, expire unused files, check paths, restrict what is written ([docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool)).
- **Poisoning.** MINJA injects malicious records into agent memory through ordinary queries with 98.2% success ([arXiv 2503.03704](https://arxiv.org/html/2503.03704v5)); detection and sanitisation proved largely ineffective ([arXiv 2601.05504](https://arxiv.org/html/2601.05504)); trust based on provenance holds up better than trust inferred from content ([arXiv 2606.22030](https://arxiv.org/pdf/2606.22030)). OWASP's agentic threats list memory poisoning first, with segmentation, provenance and expiry as mitigations (secondary summary of [the guide](https://genai.owasp.org/download/45674/)).

So: feedback must not write memory directly. A note derived from feedback should be written by a dedicated agent, in its own words, scoped (role or one project), tagged with the feedback it came from, and approved by a human.

## 3. Feedback into system changes

- **Error analysis** (Husain and Shankar): read traces, write open notes on the first failure, group them into a failure taxonomy, count, repeat; a model may help cluster but a human accepts ([post](https://hamel.dev/blog/posts/evals-faq/why-is-error-analysis-so-important-in-llm-evals-and-how-is-it-performed.html)). One issue per failure category, not per feedback item.
- **Datasets from feedback**: LangSmith routes negative-feedback runs to an annotation queue where a reviewer adds the correct answer and promotes it to a regression dataset ([annotation queues](https://docs.langchain.com/langsmith/annotation-queues)).
- **Prompt optimisers** that read feedback: LangMem's optimizer ([guide](https://langchain-ai.github.io/langmem/guides/optimize_memory_prompt/)), DSPy GEPA ([arXiv 2507.19457](https://arxiv.org/abs/2507.19457)), TextGrad ([arXiv 2406.07496](https://arxiv.org/abs/2406.07496)). None needs review by design; here every change goes through the reviewed branch flow anyway.
- **Approval signals mislead.** OpenAI's sycophancy postmortem: a reward built from thumbs up and down "can sometimes favor more agreeable responses" ([post](https://openai.com/index/expanding-on-sycophancy/)). Average ratings are not an objective.
- **Feedback is untrusted input.** MCP servers must validate tool inputs and should keep a human able to deny tool calls ([spec](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)).

## 4. How clients learn feedback exists

- MCP server `instructions` are how a server tells the client how to use it; they may go into the system prompt ([lifecycle](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)). That is where to say "after a task ends, ask the user how it went and call `give_feedback`".
- Tool descriptions, and results that carry the next step (a finished `get_task` with a feedback hint), steer the model at the moment it matters.
- MCP elicitation could ask the user for a rating directly, but only on clients that support it ([elicitation](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation)); deferred.
- Idempotency hints in tool annotations are untrusted; the server enforces one record per author and task itself.

## What we take

1. A `feedback` table: one record per task and giver, updated on resend; rating `good | mixed | bad`, fixed categories, comment, expected result, source `user | model`.
2. `give_feedback` and `list_feedback` on `/mcp/external`, described in the server instructions, hinted in finished `get_task` results and in the end-of-task notice of a caller's own task.
3. A plain good rating is recorded only; anything else becomes a triage task for one agent with `handles_feedback`, in the giver's own task tree so the giver follows it and can answer its questions.
4. The feedback agent reads feedback through its own tools; the words never go into a task's first message.
5. Memory notes from feedback always ask the human (`amend_memory/4`), carry the feedback id as provenance, and touch only the agent the feedback rated.
6. System changes go to `lead` or `debugger` with a regression case, after the giver's go-ahead, and ship through `ops` like any change.
7. Patterns over single complaints: the agent lists earlier feedback on the same agent before it decides.

Deferred: ExpeL-style vote counts and expiry of notes, a page view of feedback, a periodic clustering job, MCP elicitation, and feedback from one agent on another's subtask.
