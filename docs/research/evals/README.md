# Evals for our agents and teams

Research for [ADR 0162](../../decisions/0162-evals.md), December 2026. The question: how do we measure, in a standard way, how well the agents and teams we built do their work (not the base models), and turn what we measure into changes that make them better, while staying small?

Two cited reports, written by the `researcher` agent:

- [book.md](book.md): what fits us from "AI Evals For Engineers, PMs & QAs" (the Husain/Shankar course as a study guide), read in full. Task `t_498114d3`, $1.81.
- [practice.md](practice.md): 2024–2026 practice for evaluating agents and multi-agent systems (Anthropic, τ-bench, SWE-bench Verified, MAST, Agent-as-a-Judge, judge bias and calibration, small-n statistics, cost/Pareto, GEPA/DSPy). Task `t_f44286da`, $2.12.

The map of what we already store came from a `scout` task (`t_b8725b0d`, $0.63) and is summarised in section 2.

## 1. What the sources agree on

1. **Error analysis comes first.** Read real traces, write a note on the first thing that went wrong, group the notes into a small failure taxonomy, count them. Only then build evals, one per frequent failure ([book §2](book.md), [practice §3](practice.md)). MAST's 14 multi-agent failure modes are a ready seed for the taxonomy ([practice §1](practice.md)).
2. **Code graders first, judges second.** If a failure can be written as an if/else over the trace or the end state, check it in code. An LLM judge is for the subjective rest: one dimension per judge, binary pass/fail with the reasoning before the verdict, an `unknown` option, ideally a model family other than the agent's ([book §2](book.md), [practice §2](practice.md)).
3. **Grade outcomes, not paths.** Final state, tests (fail-to-pass and pass-to-pass), the verdict, the human's rating. Trajectory checks only where the sequence itself is a rule (never call a denied tool, ask before X) ([practice §1](practice.md)).
4. **Binary labels, calibrated.** A judge is trusted only after it agrees with the human's own labels, measured as TPR and TNR separately (and kappa), never raw agreement. Labels split train/dev/test; the test split is used once per judge version ([book §2, §5](book.md), [practice §2](practice.md)).
5. **Agents are non-deterministic.** Run k ≥ 3 trials per case and show pass^k (all k pass) next to pass@1. Compare two versions on the same cases, paired. With 20–50 cases, show intervals and claim only large or repeated differences ([practice §4](practice.md)).
6. **Cost is an axis, not a weight.** Show cost per successful task, steps, tokens and time beside success (a Pareto view); use hard gates, not one weighted score ([practice §5](practice.md)).
7. **Two suites.** A regression suite (near 100%, run on every prompt or skill change) and a capability suite (low pass rate, the growth target). Cases graduate from one to the other; a case at 0% is probably broken, one at 100% for months is saturated ([practice §3](practice.md)).
8. **Wall off the evaluator.** Whoever proposes changes must not see the held-out cases; changes are learned on one set, selected on a second, confirmed on a held-out third, and approved by the human ([book §4](book.md), [practice §6](practice.md)).
9. **Version everything.** A score means nothing without the agent version and the judge version that produced it ([book §2, §5](book.md)).
10. **Measure only to act.** A weekly review that names the top failure modes, what was changed, and whether it helped. Retire evals that never fire ([book §2, §5](book.md)).

## 2. What we already have

| Need | Already stored | Where |
| --- | --- | --- |
| Task outcome | `tasks.state`, `result`, `error`, `cost_usd`, `parent_task_id`, `team`, `workspace` | `src/ports/store/task.ts`, `schema.ts` |
| Steps and trajectory | `turn_steps` (`model_call`, `tool_call` with the gate decision), `audit` (every decision with its rule), `task_events` (`tool.called`, `run.timeout`, `run.stalled`, `subagent.*`) | `src/core/domain/steps.ts` |
| Efficiency | `turns.metrics_json` (tokens, cost, duration), `messages.attempts` | ADR 0053, `metrics-facts.ts` |
| Human judgment | `feedback` (good/mixed/bad, categories, comment, expected) | ADR 0126 |
| Verification | `Verdict: pass|fail|unknown` first line of a verifier's result, parsed on read | `verification-loop-runs.ts` |
| Questions and approvals | `ask_human` questions, approvals, grants | ADR 0093, 0144 |
| Agent versions | git history of each agent's folder | `agents/<id>/`, plugin repos |

Missing: per-dimension scores, eval cases and runs, judge verdicts, human labels of verdicts, failure labels, proposals and whether they helped. Plugin agent ids (`<plugin>.<name>`) are already in every table, so plugins need no special case.

## 3. What does not fit

LangWatch/Langfuse and any hosted platform, RAG retrieval metrics, BLEU/ROUGE-style text metrics, user-facing PII and jailbreak guardrails, multi-annotator kappa programmes, benchmark leaderboards of base models, 1,000-case suites and their power calculations ([book §3](book.md), [practice §4](practice.md)). We have one user, tens of tasks a day, and our gate already blocks in real time.

## 4. Per-role dimensions (our synthesis)

Every agent gets the same scorecard computed from stored traces at no model cost; a role adds two to four dimensions that a code check or a calibrated judge grades. The table in [practice §7](practice.md) is the starting point; ADR 0162 fixes the first set.
