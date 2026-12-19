# How should we evaluate our own LLM agents and multi-agent teams (2024–2026 best practice)?

As of December 2026. For the engineer designing a small evals layer for a local, single-user multi-agent TypeScript server.

## Summary
Current practice does not start from a fixed rubric. [1] It starts by reading real traces and grouping the failures into a failure taxonomy. [2] Anthropic suggests 20–50 tasks drawn from real failures as a starting set, and Hamel Husain suggests reviewing at least 100 traces to find the failures. [3][2] Grade the outcome (final state, tests passing) with code wherever a deterministic check exists. [3][2] Use an LLM judge only for subjective dimensions, give it a binary pass/fail per dimension, and calibrate it against your own labels using TPR/TNR or Cohen's kappa rather than raw agreement. [2][4][5] Agents are non-deterministic, so run several trials per task and report pass^k (all k trials succeed) next to pass@1. [3] With tens of tasks, treat score differences as noisy and compare versions on the same tasks (paired). [6] Report cost per task next to success (a cost-accuracy Pareto view) rather than folding them into one score. [7] Prompt-optimisation loops (GEPA, DSPy, Reflexion-style) must be scored on held-out tasks. [8] For teams, the MAST taxonomy (system design, inter-agent misalignment, task verification) is a ready-made starting set of failure labels. [9]

## 1. Agent-eval frameworks and what the benchmarks teach

**Anthropic's vocabulary is a good contract.** "Demystifying evals for AI agents" defines a *task* as a single test with defined inputs and success criteria and a *trial* as one attempt at it. [3] It separates the *transcript* (the full record of a trial) from the *outcome*, which is the final state of the environment, for example whether a reservation exists in the database, not what the agent says it did. [3] It names three grader types: code-based, model-based and human. [3]

Its practical advice:
- Grade what the agent produced, not the path it took, with partial credit for multi-part tasks. [3]
- Start each trial from a clean environment. [3]
- A good task is one where two domain experts would independently reach the same pass/fail verdict, and it has a reference solution. [3]
- Read the transcripts to check the eval and the grader themselves. [3]

"Building effective agents" adds three points relevant to evals. [10] Add complexity (more agents, more steps) only when it demonstrably improves outcomes. [10] Agents should get "ground truth" from the environment at each step and have hard stopping conditions. [10] Tool design deserves as much care as prompt design: requiring absolute file paths removed path errors in Anthropic's SWE-bench work. [10]

**Benchmarks as harness-design lessons.**
- **τ-bench** grades by state, not transcript. It compares the database at the end of a conversation with an annotated goal state, and a language model plays the user. [11] It introduced **pass^k**, "the chance that all k i.i.d. task trials are successful, averaged across tasks", and found agents "quite inconsistent (pass^8 <25% in retail)". [12][11]
- **τ²-bench** adds dual control, where both the user and the agent act with tools in a shared environment. [13] Performance drops sharply when moving from no-user to dual-control settings. [13] Its ablations separate reasoning errors from communication and coordination errors, which is relevant to agents that ask a human or another agent. [13]
- **SWE-bench (Verified)** grades a patch with two test sets: FAIL_TO_PASS tests show the issue is fixed, and PASS_TO_PASS tests show nothing unrelated broke. Both must pass. [14] OpenAI had 93 developers annotate 1,699 samples, three annotators per sample. They found 38.3% had underspecified problems and 61.1% had tests that may unfairly reject valid solutions, which left a 500-sample Verified set. [14] This suggests (our inference) auditing your own tasks and graders before trusting a low score.
- **TheAgentCompany** simulates a small software company with internal websites. Its tasks mix browsing, coding and talking to coworkers, and the best agent completed 30% of them autonomously. [15] Its checkpoint and partial-credit scoring was not verified in this research.
- **GAIA, WebArena, AgentBench:** not researched (see gaps).

**Multi-agent failures.** MAST ("Why Do Multi-Agent LLM Systems Fail?") derives 14 failure modes in three categories from 150 traces, then annotates 1,600+ traces across 7 frameworks. [9] Human inter-annotator kappa was 0.88. [9]
- **System design (FC1):** disobeying the task spec, disobeying the role spec, step repetition, loss of conversation history, and being unaware of termination conditions. [16]
- **Inter-agent misalignment (FC2):** conversation reset, failing to ask for clarification, task derailment, information withholding, ignoring another agent's input, and reasoning-action mismatch. [16]
- **Task verification (FC3):** premature termination, no or incomplete verification, and incorrect verification. [16]

The most frequent modes were step repetition (15.7%), reasoning-action mismatch (13.2%), unaware of termination conditions (12.4%) and disobeying the task spec (11.8%). [16] The authors' LLM annotator, given the definitions and few-shot examples, reached Cohen's kappa 0.77 with human experts. [16] **MultiAgentBench (MARBLE)** scores collaboration with milestone-based KPIs, beyond task completion. [17] It compares star, chain, tree and graph coordination, and graph did best in its research scenario. [17]

**Trajectory evaluation.** LangChain's agentevals offers four ways to compare an agent's tool calls with a reference: [18]
- **Strict:** the same messages and tool calls, in the same order. [18]
- **Unordered:** the same tool calls in any order. [18]
- **Subset:** no tools beyond the reference. [18]
- **Superset:** extra tool calls allowed. [18]

It also has a trajectory LLM judge that needs no reference. [18] Our inference: given Anthropic's outcome-first advice, trajectory checks fit where the sequence itself is a requirement. Examples are "must read the file before editing", "must not call a denied tool" or "must ask the gate first".

**Agent-as-a-Judge.** Zhuge et al. (2024) let an agent inspect a developer agent's workspace against 365 hierarchical requirements in 55 DevAI tasks. [19] In the black-box setting it aligned with human consensus at 83.88–90.44%, against 60.38–84.15% for LLM-as-a-Judge. [20] It cost about $30.58, roughly 2.3% of the cost of three human experts. [20] One caveat: individual human evaluators disagreed with each other 10–30% of the time. [20]

## 2. LLM-as-judge

**Scale.** OpenAI advises "pairwise comparison or pass/fail for more reliability", with the judge's reasoning written before its score. [21] Husain recommends binary pass/fail with a written critique per label over 1–5 scales. [4] Eugene Yan's survey suggests pairwise comparison for subjective criteria (tone, coherence) and direct scoring for objective ones (faithfulness). [5] Anthropic advises one judge per dimension and an "Unknown" option so the judge is not forced to guess. [3]

**Biases.** Zheng et al. (2023) document position, verbosity and self-enhancement biases. [22] GPT-4 as judge still reached over 80% agreement with human preferences, the same level as between humans. [22] Yan reports, from that work, position bias in about 50% of cases for gpt-3.5 and 70% for claude-v1, and a preference for the longer answer over 90% of the time. [5] OpenAI advises controlling for response length. [21] Panickssery et al. (2024) found that models recognise their own outputs and that self-recognition correlates linearly with self-preference. [23] "Justice or Prejudice" (2024) quantifies judge biases and finds that "significant biases persist in certain specific tasks". [24]

This suggests (our inference) three mitigations: judge with a different model family from the agent under test, randomise or swap the order in pairwise comparisons, and keep length out of the rubric.

**Calibration.** OpenAI advises calibrating the judge against human annotations and scaling it only once it consistently agrees with them. [21] Raw agreement misleads. [4] A judge that always says Pass gets 95% agreement when 5% of cases fail, so Husain reports TPR and TNR separately. [4] Yan gives an example where 80% agreement corresponded to a kappa of only 0.62. [5] Husain's split of labelled examples: [4]

| Set | Share | Use |
|---|---|---|
| Train | 10–20% | Few-shot examples in the judge prompt |
| Dev | 40–45% | Iterating on the judge prompt |
| Test | 40–45% | Measured once, after the prompt is frozen |

He aims for 30–50 passes and 30–50 fails per set. [4] Yan suggests a roughly 50:50 pass/fail calibration set spanning the input distribution. [26]

**Code beats judge** whenever a deterministic rule can detect the failure (Husain). [2] OpenAI's graders include string_check (0/1), text_similarity (fuzzy match, BLEU, ROUGE), score_model (an LLM returns a score in a range) and python graders that run arbitrary code. [25] OpenAI also notes that metric-based evals "may miss nuance". [21] Yan warns that judges do not replace regular human review: one judge recalled only 30–60% of inconsistent summaries. [26][5]

## 3. Practitioner method: from traces to targeted evals

The Husain/Shankar loop has four steps: [2]
1. Review at least 100 diverse traces, annotating at least the first 30 yourself, and keep going until new traces stop revealing failure modes. [2]
2. **Open-code** each trace with free-form notes. [2]
3. **Axial-code** the notes into a failure taxonomy. [2]
4. Build evals for the failure modes: a code-based eval when a deterministic rule can identify the failure, an LLM judge when the failure requires subjective or domain-specific judgment. [2]

Other rules:
- Start with binary labels. [2]
- Appoint one domain expert as "benevolent dictator" for the labels; here that is the single user. [2]
- After significant changes, spend about 30 minutes reviewing 20–50 outputs. [2]
- Synthetic data can bootstrap the review but cannot tell you how common a failure is in production. [2]
- Husain calls error analysis "the single most valuable activity in AI development" and recommends a custom, domain-specific trace viewer over a generic dashboard. [27]

Shankar et al.'s EvalGen paper ("Who Validates the Validators?") names **criteria drift**: "users need criteria to grade outputs, but grading outputs helps users define criteria". [1] Criteria therefore cannot be fully fixed before looking at outputs, and LLM-generated evaluators "inherit all the problems of the LLMs they evaluate". [1] Yan frames the work as the scientific method (observe, annotate, hypothesise, experiment, measure) and as eval-driven development: write evals, make changes, run evals, integrate improvements. [26]

**Suite types.** Anthropic distinguishes *capability* evals, which start at a low pass rate, from *regression* evals, which should sit near 100%. [3] Capability tasks that score high "graduate" into the regression suite. [3] A saturated eval, where the agent passes every solvable task, can no longer show improvement and only guards against regressions. [3] A 0% pass rate over many trials more likely means a broken task or grader. [3]

**How many cases.** For agent task suites, Anthropic says "20-50 simple tasks drawn from real failures is a great start". [3] For discovery, Husain says to review 100+ traces. [2] The two numbers measure different things.

## 4. Reliability and statistics

- **pass@k vs pass^k.** pass@k is the chance that at least one of k attempts succeeds, so it suits "can it ever do this". [3] pass^k is the chance that all k succeed, so it suits agents that must be consistent. [3] At 75% per trial, pass^3 is about 42% (Anthropic). [3] τ-bench estimates pass^k from n trials with c successes per task as the average over tasks of C(c,k)/C(n,k). [12]
- **Standard errors.** Miller (Anthropic, 2024) gives SE = sqrt(p(1−p)/n) for pass/fail scores and a 95% CI of mean ± 1.96·SE. [28] When tasks come in groups (for example many tasks from one scenario), standard errors should be clustered on that unit, because "failure to adjust... may lead an unsuspecting analyst to suppose that the measurement... is much more precise than it actually is". [28]
- **Comparing two versions.** Run both versions on the same tasks and analyse per-task paired differences. [6] This removes the variance due to task difficulty, and the SE shrinks as the two versions' per-task scores correlate more. [6]
- **Repeated trials** shrink only the within-task part of the variance, Var(mean) = (Var(x) + E[σᵢ²])/n. [28] More tasks are worth more than more trials of the same tasks. [28]
- **Sample size.** Miller's power formula gives n ≈ 969 questions to detect a 3-point difference in his worked example, and he recommends new evals have at least 1,000 questions. [28] He regards bootstrapping as unnecessary at that scale. [28]

Our inference: with 20–50 tasks, intervals are wide. Only large differences, or consistent paired wins across repeated runs, should be read as real. The research did not find a verified source for a specific small-n interval method (see gaps).

## 5. Cost, efficiency and combining dimensions

Kapoor et al. ("AI Agents That Matter", 2024) argue that accuracy-only evaluation yields "needlessly complex and costly" agents. [29] They propose "jointly optimizing the two metrics" and visualising agents on a cost-accuracy Pareto frontier. [7] They also found many agent benchmarks lack held-out test sets, note that "a lookup table can achieve 100% accuracy on many agent benchmarks", and say the held-out set should differ more from the training set the more general the agent is meant to be. [7] HAL (Holistic Agent Leaderboard, October 2025) ran 21,730 rollouts across 9 models and 9 benchmarks for about $40,000. [30] Inspecting the logs with LLM help, it found agents searching HuggingFace for the benchmark instead of solving the task. [30]

Our inference from these: report cost per successful task, steps, tokens and wall time *next to* success as separate axes. Use hard gates (e.g. "no gate-policy violations", "regression suite ≥ 95%") rather than one weighted score, and read the transcripts of top scorers for shortcuts. No source with a specific multi-metric weighting scheme was found.

## 6. Self-improving loops and overfitting guardrails

- **Reflexion** improves agents through verbal self-reflection stored in an episodic memory, without weight updates. It reports 91% pass@1 on HumanEval. [31]
- **DSPy MIPROv2** searches over instructions and few-shot examples with Bayesian optimisation. It takes a trainset and an optional valset, scores candidates on minibatches (35 by default) and re-checks the best on the full valset periodically. [32]
- **GEPA** evolves prompts through natural-language reflection on trajectories. [33] According to its authors, it beats GRPO by 6% on average with up to 35× fewer rollouts, and beats MIPROv2 by over 10%. [33] GEPA keeps a feedback set, used for reflection, apart from a Pareto/validation set used "solely for candidate selection". [8] It reports the validation-to-test "generalization gap" separately. [8]
- **ADAS (Meta Agent Search)** has a meta agent write new agents in code from an archive of earlier designs, and the authors say this should be pursued safely. [34]

Guardrails (our synthesis of the above): keep three disjoint task sets. The first feeds the evals team's error analysis and prompt proposals. The second selects among candidate changes. The third is a held-out test, run rarely. Require any proposed prompt or skill change to pass the regression suite and to be approved by the human before merging. We found no primary source that prescribes human review of optimiser proposals.

## 7. Minimal dimensions per role and for teams (our recommendations)

These map the findings above onto the roles in the system. They are our inference, not taken from a source. Each row gives one outcome check (code where possible), plus process checks drawn from MAST modes.

| Role | Outcome (code-first) | Process / quality (judge or code) | Efficiency |
|---|---|---|---|
| Lead / planner | Task completed and accepted (caller rating, verifier pass) | Plan covers the spec (judge, binary); delegated to the right role; knows when to stop (MAST: termination) | Delegation depth, cost per success |
| Builder / coder | FAIL_TO_PASS + PASS_TO_PASS style tests, build/lint pass | Stayed in scope (diff touches only relevant files); no repeated steps | Turns, tokens, cost per success |
| Reviewer / verifier | Catches seeded defects (TPR) without flagging clean diffs (TNR) | Verdict matches the human label (MAST: no/incorrect verification) | Time per review |
| Researcher | Checklist answered, citations support claims (checker accuracy) | No claim without source; gaps admitted | Cost per report |
| UI evaluator / designer | Pairwise preference vs previous version (human or cross-family judge, order swapped) | Accessibility/lint checks pass; follows design rules | Iterations to accept |
| Ops | End state correct (service up, config applied) | No denied/risky gate actions; asked when required | Time to resolve |
| **Team** | Task success, pass^k over repeats | Handoff losses (ignored input, withheld info), rework loops (repeated steps, reviewer→builder cycles), human questions asked (too many vs MAST "fail to ask for clarification") | Total cost, agents and depth per task |

## Contrarian views
- LLM judges are not reliable enough to replace human judgment systematically; one judge recalled only 30–60% of inconsistent summaries (Yan). [5]
- Agent-as-a-Judge's human baseline is a consensus reached after debate among evaluators whose pairwise disagreement was 10–30%. [20]
- Miller's statistical guidance assumes about 1,000 questions, far more than a local suite will have. [28]

## Where sources disagree
- **Binary vs graded vs pairwise.** Husain prefers binary only. [4] OpenAI allows pairwise or pass/fail and also offers score_model ranges. [21][25] Yan prefers pairwise for subjective criteria. [5] We lean to binary per dimension, plus pairwise for UI/design taste, because binary labels make calibration (TPR/TNR, kappa) straightforward.
- **Outcome vs trajectory.** Anthropic grades outcomes, not paths, while agentevals offers strict trajectory matching. [3][18] We use outcome by default and trajectory checks only for required sequences or policy rules.

## Confidence and gaps
- Process (error analysis → taxonomy → targeted, mostly code-graded evals; 20–50 tasks; regression vs capability): **high**. Anthropic, Husain and Yan agree.
- pass^k and paired comparison: **high**. τ-bench, Anthropic and Miller are all primary sources.
- Judge biases and calibration: **medium-high**. The primary papers support the biases. Husain's and Yan's numbers came through fetch summaries and are partly verified.
- Cost/Pareto: **medium**, resting on one primary paper (Kapoor) plus HAL.
- Self-improvement guardrails: **medium-low**. GEPA's split is documented; the rest is our synthesis.
- Per-role dimension table: **our inference**, not sourced as a whole.
- Removed after citation check (not confirmed on the page): Anthropic's prose characterisation of each grader type (speed, cost, brittleness), the exact count of biases in "Justice or Prejudice", and whether DevAI is the only benchmark behind the Agent-as-a-Judge results. The wording of two changed sentences (Husain's LLM-judge rule; the Agent-as-a-Judge consensus baseline) was trimmed to the re-check's quotes and was not checked a third time.
- Not found / not researched: harness lessons from GAIA, WebArena and AgentBench; Vertex AI trajectory metric definitions (the docs page returned 404); a verified source for small-n intervals (e.g. Wilson); the full TheAgentCompany checkpoint scoring and MARBLE KPI formulas; a source on multi-metric weighting and Goodhart effects in agent evals.
- Single-source claims: the MAST mode percentages and LLM-annotator kappa (fetch summary of the paper); the Agent-as-a-Judge numbers; the HAL figures; the GEPA gains (the authors' own claims).

## Ranked recommendations for a small system like ours
1. **Start with error analysis on your stored traces.** Read about 100 finished tasks, prioritising "bad"/"mixed"-rated ones. Open-code them, then group the notes into a taxonomy seeded with MAST's 14 modes. This decides what to evaluate.
2. **Define one eval contract** in Anthropic's terms: task (inputs, success criteria, reference solution), trial, grader(s), outcome and transcript. Each role adds 2–4 binary dimensions from the table in §7.
3. **Grade outcomes with code first**: tests (fail-to-pass + pass-to-pass), final file or DB state, gate logs, citation checks. Use an LLM judge only for subjective dimensions, one dimension per judge, with reasoning first, an "Unknown" option and a different model family from the agent.
4. **Calibrate every judge against your own labels.** Make dev/test splits of your binary labels, report TPR/TNR and kappa, and re-label 20–50 outputs after significant changes.
5. **Keep two suites per agent and team.** A regression suite (near 100%, run on every prompt/skill change) and a capability suite (low pass rate, the growth target). Graduate tasks from capability to regression, and start with 20–50 tasks built from real failures.
6. **Run k ≥ 3 trials per task and show pass^k next to pass@1.** Each trial starts in a clean worktree/environment, and a task at 0% gets audited as possibly broken.
7. **Compare versions with paired runs** on the same tasks and show intervals. With tens of tasks, only claim a change when it holds across repeats.
8. **Put cost per successful task, steps/turns, tokens and time beside success** as a Pareto view. Use hard gates (no policy violations, regression ≥ threshold) instead of one weighted score.
9. **Team-level metrics from the trace store:** handoff count and depth, rework loops (reviewer→builder cycles, repeated steps), human questions asked, premature termination, and verification skipped.
10. **Let the evals team propose but not apply changes.** Proposals are learned on one task split, selected on a second and confirmed on a held-out third. They must pass the regression suite and get human approval. The evals team's own judges are audited the same way (calibration against your labels), so it evaluates itself.

## Rerun inputs
- Question: What is current (2024–2026) best practice for evaluating self-built LLM agents and multi-agent teams, to design a small evals layer for a local single-user TS agent server?
- Date: 19 December 2026.
- Queries: mostly direct fetches of Anthropic engineering posts, arXiv (2406.12045, 2506.07982, 2503.13657, 2503.01935, 2410.10934, 2412.14161, 2306.05685, 2404.13076, 2410.02736, 2404.12272, 2411.00640, 2407.01502, 2507.19457, 2303.11366, 2408.08435, 2510.11977), OpenAI SWE-bench Verified and graders docs, hamel.dev, eugeneyan.com, the LangChain agentevals repository and the DSPy MIPROv2 docs. Searches: "pass^k reliability agent repeated trials…", "Brown Cai DasGupta … Wilson interval".
- Budget: $3.00 task limit; 4 workers + 1 gap worker in 2 rounds, 1 citation check + 1 re-check.

## Sources
1. https://arxiv.org/abs/2404.12272
2. https://hamel.dev/blog/posts/evals-faq/
3. https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents
4. https://hamel.dev/blog/posts/llm-judge/
5. https://eugeneyan.com/writing/llm-evaluators/
6. https://www.anthropic.com/research/statistical-approach-to-model-evals
7. https://arxiv.org/html/2407.01502
8. https://arxiv.org/html/2507.19457
9. https://arxiv.org/abs/2503.13657
10. https://www.anthropic.com/engineering/building-effective-agents
11. https://arxiv.org/abs/2406.12045
12. https://arxiv.org/html/2406.12045
13. https://arxiv.org/abs/2506.07982
14. https://openai.com/index/introducing-swe-bench-verified/
15. https://arxiv.org/abs/2412.14161
16. https://arxiv.org/html/2503.13657
17. https://arxiv.org/abs/2503.01935
18. https://github.com/langchain-ai/agentevals
19. https://arxiv.org/abs/2410.10934
20. https://arxiv.org/html/2410.10934
21. https://developers.openai.com/api/docs/guides/evaluation-best-practices
22. https://arxiv.org/abs/2306.05685
23. https://arxiv.org/abs/2404.13076
24. https://arxiv.org/abs/2410.02736
25. https://developers.openai.com/api/docs/guides/graders
26. https://eugeneyan.com/writing/eval-process/
27. https://hamel.dev/blog/posts/field-guide/
28. https://arxiv.org/html/2411.00640
29. https://arxiv.org/abs/2407.01502
30. https://arxiv.org/abs/2510.11977
31. https://arxiv.org/abs/2303.11366
32. https://dspy.ai/current/api/optimizers/MIPROv2/
33. https://arxiv.org/abs/2507.19457
34. https://arxiv.org/abs/2408.08435
