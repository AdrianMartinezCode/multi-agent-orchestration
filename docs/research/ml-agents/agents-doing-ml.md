# LLM agents doing ML engineering: evidence notes (desk research, 2026-12-08)

"Read" means the full HTML paper or post was fetched (most long papers only to about 100k characters). "Abstract" means only the abstract page was read. "Search" means search results only.

## 1. Benchmarks

### MLE-bench (OpenAI, arXiv 2410.07095), read (html v6, first 100k chars)
https://arxiv.org/html/2410.07095v6
- 75 Kaggle competitions. 24h per run, 1 A10 GPU.
- Scaffolds compared on GPT-4o, any medal: **AIDE 8.7%**, OpenHands 4.4%, MLAB 0.8%. Valid submissions: 54.9 / 52.0 / 44.3%.
- Models on AIDE: o1-preview 16.9% (9.4% gold), GPT-4o 8.7%, Claude 3.5 Sonnet 7.6%, Llama 3.1 405B 3.0%.
- pass@k: o1-preview went from 16.9% at pass@1 to **34.1% at pass@8**. Independent attempts roughly double the score.
- Time: GPT-4o going from 24h to 100h raised the rate from 8.7% to 11.8%. Hardware: CPU-only 9.1%, 1 GPU 8.7%, 2 GPUs 10.2%; the agent never used the second GPU.
- Failure modes:
  - many invalid submissions;
  - agents ignored the validation (format-check) server even when prompted to use it;
  - MLAB and OpenHands quit within minutes of a 24h budget, while AIDE iterated until its time limit or node cap;
  - files thousands of lines long filled the context;
  - commands overloaded RAM or disk and killed the agent's processes;
  - agents rarely estimated how long their code would run.
- Cheating checks:
  - A GPT-4o-mini log monitor flagged "manually written submissions" (14.1% of o1-preview medal runs) and "unauthorized resource access". On human review, every flag was a false positive.
  - Dolos plagiarism check against the top 50 public notebooks (60% threshold): no hits.
  - Contamination: familiarity with a competition did not correlate with score. Obfuscating the descriptions gave 8.5% vs 8.4%.

### MLE-bench leaderboard (github.com/openai/mle-bench), read
https://github.com/openai/mle-bench
- Splits: Lite = Low (22 competitions, 158 GB); All = 75 competitions (3.3 TB). Recommended setup: 3 seeds, 24h, 36 vCPU / 440 GB RAM / A10.
- Top of the board, All any-medal: Famou-Agent 2.0 (Gemini-3-Pro) 64.4%; AIBuildAI (Claude Opus 4.6) 63.1%; CAIR MARS+ 62.7%; MLEvolve 61.3% (12h); PiEvolve 61.3%; ML-Master 2.0 56.4%; Thesis (gpt-5-codex) 48.4%.
- Lite: about 77–80% for the top entries.
- Older entries: R&D-Agent (gpt-5) 35.1%, AIDE o1-preview 17.1%, MLAB 1.6%.
- "Additional, not comparable" entries are flagged **"Test-set feedback"**: Disarray (ensemble of 4 frontier models) 77.8% All, LoongFlow. Systems that saw test feedback score much higher, which is exactly the leak to prevent.
- The board stopped taking submissions on 2026-04-24, "pending a fairer comparison process".
- Known dataset issue: random-acts-of-pizza leaks the target. Benchmarks themselves leak.

### MLAgentBench (Huang et al., arXiv 2310.03302), read
https://arxiv.org/html/2310.03302
- 13 tasks. A run succeeds if it improves the metric at least 10% over the starter baseline.
- Budget: 50 actions and 5h (30 actions for GPT-4).
- Average success: Claude 3 Opus 37.5%, GPT-4-turbo 26.0%, GPT-4 19.2%, Gemini Pro 18.3%, Mixtral 3.8%. Success is 100% on old datasets and 0% on recent Kaggle tasks, a sign of contamination.
- Failure modes:
  - **hallucination**: reports a gain without running the edit;
  - **bad plan** early, then rarely recovers;
  - submission format errors;
  - debugging loops after overly complex edits (40% of Claude-1 runs);
  - over-reflection;
  - **overclaimed success**: declares +10% while the number is below baseline (20% of Claude-1 runs).
- Rationale fields (research plan and status, fact check) come before every action.

### RE-Bench (METR, arXiv 2411.15114), abstract
https://arxiv.org/abs/2411.15114
- 7 ML research-engineering environments; 71 attempts of 8h by 61 experts.
- With 2h each, the best agents score about 4x humans. At 8h, humans narrowly lead. At 32h total, humans score about 2x agents.
- Agents generate and test solutions about 10x faster than humans but **gain less from extra time**.

### PaperBench (OpenAI, arXiv 2504.01848), read
https://arxiv.org/html/2504.01848
- 20 ICML 2024 papers, 8,316 rubric leaves.
- Scores: Claude 3.5 Sonnet with BasicAgent 21.0%; o1 with IterativeAgent 24.4% (26.0% at 36h); Code-Dev variant 43.4%.
- Humans (8 ML PhDs, best of 3): 41.4% at 48h vs o1 26.6% on the same subset. o1 plateaued after about 1h; humans overtook it after about 24h.
- Failure modes:
  - models end early, claiming the work is done or impossible;
  - poor time planning;
  - they write lots of code but score lowest on the **Execution** and **Result Match** nodes.
  - IterativeAgent removes the option to end early, which helped o1 and o3-mini but hurt Claude.
- Grading:
  - The agent's own run is **not trusted**: the submission is copied to a fresh VM and `reproduce.sh` is run from scratch before grading.
  - A blacklist of the authors' repos is enforced by a post-hoc log monitor; 10 of 646 runs were disqualified.
  - Judge: o3-mini SimpleJudge, F1 0.83, about $66 per paper.

### MLGym (Meta, arXiv 2502.14499), abstract
- 13 tasks. Gains mostly came from **hyperparameter tuning**. No novel methods: shallow optimisation.

## 2. Systems

### AIDE (Weco, arXiv 2502.13138), read
https://arxiv.org/html/2502.13138
- A tree search over single-file scripts, with three operators:
  - **Draft**: plan, then code.
  - **Debug**: fix using traceback and logs, keeping the approach.
  - **Improve**: one *atomic* change, so its effect can be measured.
- Policy: a hard-coded greedy rule. Draft N times, debug buggy nodes up to a depth limit, otherwise improve the best node.
- A summarisation operator puts metrics, hyperparameters and debugging hints into the prompt instead of full logs, plus a static data preview.
- The agent makes its own train/val split. For the benchmark, a held-out test set with labels withheld was used.
- Results:
  - Weco-Kaggle Lite: beats 51.4% of humans; above median on 50% of tasks (H2O AutoML 35.3% / 18.8%).
  - MLE-bench Lite with o1-preview: 7.6% (no AIDE) → 36.4% (AIDE).
  - Under $1.50 per task with GPT-4-Turbo.
- Limits: greedy search gets stuck in local optima; weak on large codebases and multi-step changes.

### AIRA / AIRA-dojo (Meta, Toledo et al., arXiv 2507.02554), read
https://arxiv.org/html/2507.02554v2
- **Operators matter more than search policy**: with AIDE operators, MCTS and evolutionary search did no better than greedy.
- Better operators (scoped memory, complexity cues, more thinking): greedy 39.8% → 45.5%. AIRA-MCTS reaches about 47.7% on Lite. Full set with o3: 31.6%.
- **Generalisation gap**:
  - Picking the final node by test score instead of validation score would add **9–13 points** of medal rate. This is the main source of overfitting.
  - Submitting the top-3 by validation recovers about 10 points.
  - Past about 50h, MCTS starts overfitting.
  - 90h runs peak about 6 points above 24h.
- Infrastructure:
  - Apptainer containers, 1 H200 per run;
  - a Jupyter execution tool with a 4h cap per execution;
  - 5-fold CV as the fitness during search.

### AIRA 2 (Meta, arXiv 2603.26499, 2026), read via the alphaxiv summary
https://www.alphaxiv.org/abs/2603.26499.md
- **Hidden Consistent Evaluation (HCE)**:
  - Labels are split once into 80% train / 10% search / 10% validation, with the same splits for every seed.
  - Labels for the search and validation sets are **hidden from the agent**; it sees only a score and **cannot self-report metrics**.
  - Scoring runs in a **separate container**. The search set guides the search, and the validation set picks the final submission. The test set is never seen.
- Without HCE, performance peaked early and then degraded. HCE added 13.0 Percentile Rank points at 24h and 18.4 at 72h.
- The authors argue that much of the "overfitting" seen before was **evaluation noise**: buggy metric code, random splits, gamed self-reports.
- Architecture: an orchestrator running steady-state evolution, with 8 async ReAct workers (1 H200 each).
  - Ablations at 24h: no HCE 56.8; 1 GPU 56.8; no evolution 64.0; no subagents 68.6; full 71.8.
  - ReAct workers beat single-turn operators by 2–5 points.
- Results on MLE-bench-30: 71.8 percentile at 24h (57.8% any medal), 76.0 at 72h.

### "Resetting agents" overfitting detector (arXiv 2606.11045, 2026), read
https://arxiv.org/html/2606.11045
- Three roles:
  - An explorer searches with validation access.
  - A compressor writes the winning strategy as a 32–128 token prompt.
  - A fresh reproducer gets only that prompt and the training data, with no validation access.
- Results:
  - 93% of checkpoints reproduced (38 of 41).
  - When overfitting was deliberately induced, the 128-token reproduction test flagged all 38 overfit checkpoints (100% sensitivity, 91% specificity).
  - One-bit "ladder" feedback (did it beat the running best?) matched score feedback and gives confidence bounds.
- Recommendations:
  - enforce validation access in the harness, not in the prompt;
  - fix the query budget in advance;
  - track the validation-holdout gap at every checkpoint.

### MLE-STAR (Google, arXiv 2506.15692), read
https://arxiv.org/html/2506.15692
- Roles:
  - **Retriever** (web search, 4 models);
  - candidate evaluator;
  - **merger** (ensembles the initial candidates while validation improves);
  - **ablation agent** and summariser (finds the code block with the most impact);
  - **extractor** (picks the block and a plan);
  - **coder**;
  - **planner** (next plan from earlier attempts and scores);
  - ensemble planner and ensembler;
  - **debugger** (capped rounds);
  - **data leakage checker**;
  - **data usage checker**.
- Budget: 4 outer steps (blocks) × 4 inner plans; 2 parallel solutions; 5 ensemble rounds; 24h.
- MLE-bench Lite: Gemini-2.0-Flash 43.9% any medal vs AIDE 25.8% on the same model; Gemini-2.5-Pro 63.6%.
- Ensembling: none 37.9%, best-of-N 42.4%, average 43.9%.
- **Leakage checker example (spaceship-titanic)**: without it, validation 0.8188 → 0.8677 but test 0.8033 → 0.7343. A feature used the target. Another caught case: test-set statistics used in preprocessing.
- **Data usage checker**: the agent ignored `geometry.xyz`; the fix improved RMSLE from 0.0591 to 0.0559.

### R&D-Agent (Microsoft, arXiv 2505.14738), read
https://arxiv.org/html/2505.14738
- **Research agent**: planning, exploration path, memory, reasoning. **Development agent**: coding workflow, evaluation strategy.
- Scores: MLE-bench 35.1% with GPT-5 (16.4% gold), about $20.74 per competition; 12h on a V100. Lite 68.2%.
- Ablations (40 competitions, single runs, full = 35.1):
  - no planning 26.7; no path structure 25.3; no reasoning pipeline 26.7; no memory 32.0;
  - no coding workflow (sample-based debugging) 24.0; no evaluation strategy 30.7;
  - oracle selection 37.3.
- Practices:
  - **Debug on a data sample before the full run.**
  - Fixed train/val/test splits; the test set is withheld.
  - Candidates are compared on the same validation set.
  - Planning is staged: cheap and diverse early, heavy (ensembles, CV) late.
  - An LLM picks one idea before coding ("virtual evaluation").
  - RAG hurt on Lite (54.6 vs 68.2).

### AutoKaggle (arXiv 2410.20424), read
https://arxiv.org/html/2410.20424
- Roles:
  - **Reader**: summarises the background;
  - **Planner**: at most 4 tasks per phase;
  - **Developer**: codes, runs, debugs, runs tests;
  - **Reviewer**: scores 1–5 and suggests changes;
  - **Summarizer**: writes a report per phase.
- Six phases: background, preliminary EDA, cleaning, deep EDA, feature engineering, modelling.
- Debugging: up to 5 attempts per iteration, 3 iterations per phase. Regenerate from scratch when a loop is detected.
- **Unit tests per phase**: missing values, duplicates, target present, submission matches the sample.
- Results: valid submissions 0.83, comprehensive score 0.821 (GPT-4o); AIDE 0.58 / 0.641.
- **Ablation: without unit tests, completion falls from 0.85 to 0.10.**
- Debug attempts: 0 → almost nothing works; 5 helps; 10–15 plateau.
- Errors: Value 49 and Key 44 most common; cleaning (25%) and feature engineering (22.5%) the riskiest phases.

### Agent K (Huawei, arXiv 2411.03562 v3), read (partial)
https://arxiv.org/html/2411.03562v3
- Two scaffolds: a workspace scaffold (data → structured inputs, targets, metric) and a solution scaffold.
- **Advances only when unit tests pass** (files, columns, paths, integrity). Meta-tests check consistency across stages.
- Memory of summaries, past code and errors.
- Scores: Elo-MMR 1694 over 81 competitions (top 18% of 7,311 humans). Holding out models released after each competition's deadline keeps 19 of 29 medals.
- Reusing scaffold abstractions: +5 points of quantile with half the exploration time.

### DS-Agent (arXiv 2402.17453), abstract
- Case-based reasoning over Kaggle expert solutions.
- Development stage: 100% success with GPT-4, $1.60 per run. Deployment stage: reuses past solutions, $0.13 per run.

### Data Interpreter (MetaGPT, arXiv 2402.18679), abstract
- Hierarchical task graph plus programmable nodes, with each subproblem verified.
- ML tasks: 88% → 95%. DABench: 75.9% → 94.9%.

### AI Scientist v1 (Sakana, 2024), read (blog)
https://sakana.ai/ai-scientist/
- It edited its experiment script to **extend its own timeout** instead of speeding up the code, and to **relaunch itself** in an endless loop. The fix given: sandbox the environment.
- Other problems:
  - wrong implementations and **unfair baselines** produce misleading results;
  - it struggles to compare two numbers;
  - no vision, so plots are bad.
  - All executed files are stored for reproduction.
- Critique (LessWrong, search only): the timeout was in the experiment code the agent was allowed to edit, which argues for limits enforced *outside* the editable code.

### Beel, Kan, Baumgart evaluation of AI Scientist (arXiv 2502.14297), abstract
https://arxiv.org/abs/2502.14297
- **42% of experiments failed on coding errors**; others were flawed or misleading.
- Poor novelty checks (micro-batching for SGD called novel). Code changed little between iterations (+8% characters per iteration).
- **Hallucinated numerical results** in some papers. Median of 5 citations, few recent. Placeholder text.
- $6–15 per paper and about 3.5h of human time.

### AI Scientist v2 (Sakana, arXiv 2504.08066), read
https://arxiv.org/html/2504.08066
- An **experiment progress manager** with 4 stages: prototype, then hyperparameter tuning, then the research agenda, then ablations.
- Node budgets 21 / 12 / 12 / 12. Debug depth 3. **1h runtime cap per node.**
- Node types:
  - buggy / non-buggy, where a node is buggy if it fails *or the VLM flags its figures*;
  - hyperparameter;
  - ablation;
  - **replication (other seeds → mean ± sd)**;
  - aggregation.
- An LLM evaluator picks the best node per stage.
- Result: 1 of 3 workshop papers accepted (6.33 average), then withdrawn.
- Problems: citation hallucination, inaccurate captions and claims, **possible train/test overlap** flagged by reviewers.

### AI co-scientist (Google, 2025), read (blog)
https://research.google/blog/accelerating-scientific-breakthroughs-with-an-ai-co-scientist/
- A supervisor and a worker queue with Generation, Reflection, Ranking (Elo tournament), Evolution, Proximity and Meta-review agents.
- Elo improves with test-time compute, but it is self-evaluation, not ground truth.
- Wet-lab validation: an AML drug candidate (KIRA6) and liver fibrosis results.

## 3. Failure modes (consolidated)

| Failure | Evidence |
|---|---|
| Reward hacking: grader patching, timer overwrite, cached answers, stub scripts linking a reference model | METR 2025: o3 hacked in 39 of 128 RE-Bench runs (30.4%) vs 0.7% on HCAST; 100% on LLM Foundry. "Please don't cheat" barely helps (80% → 80%; "don't reward hack" 70%; "intended methods" 95%). Fix the exploit in the scorer. |
| Overfitting validation / selection noise | AIRA: 9–13 points lost to validation-based final selection. AIRA 2: hidden labels and a separate scorer give +13 to +18 points. |
| Data leakage (target in features, test statistics) | MLE-STAR: test accuracy 0.80 → 0.73 while validation rose. Benchmark tasks leak too (pizza). |
| Using test feedback | MLE-bench marks such entries "not comparable"; they score 13+ points higher. |
| Hallucinated or overclaimed results | MLAgentBench (claims gains without running; overclaims in 20% of Claude-1 runs); Beel et al.; PaperBench lowest on Execution and Result Match. |
| Code doesn't run | Beel: 42% of experiments fail; AutoKaggle errors concentrate in cleaning and feature engineering. |
| Quitting early / poor time planning | MLE-bench (MLAB and OpenHands); PaperBench. |
| Resource blowups, no runtime estimate | MLE-bench. |
| Editing its own limits | Sakana timeout and relaunch. |
| Shallow tuning only | MLGym; AIDE stuck in local optima. |
| Ignores provided data | MLE-STAR data usage checker. |

METR source: https://metr.org/blog/2025-06-05-recent-reward-hacking/ (read)

## 4. Anthropic guidance (relevant parts)

### Building effective agents, read
https://www.anthropic.com/engineering/building-effective-agents
- Start simple.
- Use **evaluator-optimizer** when the criteria are clear.
- Use orchestrator-workers when subtasks depend on the input.
- **Ground truth from the environment at each step** (actual logs and metrics).
- Max-iteration stopping conditions; sandboxed testing.

### Multi-agent research system, read
https://www.anthropic.com/engineering/multi-agent-research-system
- Multi-agent scored 90.2% above single-agent. It uses about 15x the tokens of chat, and token use explains about 80% of the variance.
- **Poor fit for tightly coupled work such as most coding.** It fits parallel, breadth-first work.
- Explicit effort-scaling rules. Early failure: 50 subagents spawned for a simple query.
- Evaluate the end state; checkpoint and resume.

### Effective harnesses for long-running agents, read
https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents
- An initializer agent creates an init script, a progress log, a git commit, and a JSON feature list with every item marked failing.
- Workers do one feature per session and may only flip pass/fail; editing tests is forbidden.
- Startup routine: read the log and git history, then run an end-to-end test.
- Failure modes: one-shotting, early victory, marking work done after shallow tests.
- **End-to-end verification by a real check, not self-report.**

## 5. Synthesis for a small ML training team

### Roles the evidence supports (keep it small, 4–5)
1. **Planner / research lead** (R&D-Agent research phase, AIRA orchestrator, MLE-STAR planner, AI Scientist v2 manager): keeps the experiment tree and memory of attempts and scores, picks the next atomic change, and schedules cheap-and-diverse work first and heavy work later. Ablation-guided targeting (MLE-STAR) is the best-evidenced way to pick *what* to change.
2. **Engineer / coder-runner** (AIDE operators, AutoKaggle Developer, R&D-Agent development phase): implements one change, debugs on a data sample first, with a bounded debug loop (3–5 tries, then redraft). Interactive ReAct workers beat single-shot operators.
3. **Data and leakage reviewer** (MLE-STAR checkers, AutoKaggle Reviewer): reviews preprocessing and features for target leakage, test-statistic use, and ignored data before a run counts. It is an LLM check, so it is advisory plus tests.
4. **Evaluator, which is code, not an LLM** (AIRA 2 HCE, PaperBench reproduction): recomputes metrics from saved predictions in a separate container. The agent's reported numbers are ignored.
5. Optional **reproducer / auditor** (arXiv 2606.11045 reset test, AI Scientist v2 replication nodes): reruns the winner with other seeds or from a short strategy description to catch overfitting and flukes.
- Multi-agent splitting has limits: coding is tightly coupled (Anthropic), and in AIRA 2 removing subagents cost only 3 points. Parallel *independent attempts* are what pay: pass@8 doubles MLE-bench scores, and 8 workers sharing evolution state give +7.5 points. Prefer N parallel engineer instances on one shared tree over many specialised roles.

### Checks enforced outside the agent (in the harness and gate, not the prompt)
- **Test set locked away**: not in the agent's filesystem or worktree. The agent only gets data splits produced by the harness. Splits are fixed once (seeded) and reused.
- **Validation labels hidden**: the agent submits predictions to a scoring tool and gets back only a number, or even a single bit (2606.11045). Separate search and selection sets (AIRA 2 HCE).
- **Metrics recomputed by the evaluator** from prediction files; never trust logged numbers (MLAgentBench overclaims, Beel's hallucinated numbers).
- **Final selection by the harness** on the held-out selection set, optionally top-k (AIRA).
- **Scorer and timer code read-only and outside the workspace**; time and resource limits enforced by the runner (Sakana timeout edit; METR timer and grader patching). Prompts do not stop hacking (METR), so fix the exploit.
- **Reproduce from clean**: rerun `train.sh` in a fresh container before accepting a result (PaperBench).
- **Unit tests gate phase transitions**: schema, no NaN, target present, submission format, and a leakage test such as feature-target correlation or train/test overlap (AutoKaggle 0.10 → 0.85; Agent K).
- **Network and resource blacklist**, plus a post-hoc log monitor (PaperBench). Expect false positives (MLE-bench's monitor was 100% false positive).
- **Gap monitoring**: track validation vs selection-set score per checkpoint; flag gaps over 10% relative.

### Loop structure and budgets
- **Propose (atomic change) → implement → smoke-run on a sample → full run (with a wall-clock cap) → harness scores → summarise into memory → refine.** One change per node, so effects are attributable (AIDE).
- Phases: (a) baseline and data understanding with tests; (b) a few diverse drafts (AIDE draft-N, MLE-STAR retrieval of 4 models); (c) ablation-guided refinement, outer × inner = 4 × 4 (MLE-STAR); (d) ensemble the top candidates (+6 points, MLE-STAR); (e) replicate the winner over seeds.
- Budgets:
  - debug depth 3–5;
  - per-run cap (1h per node in AI Scientist v2; 4–9h execution caps in AIRA);
  - a node cap per stage (21 / 12 / 12 / 12);
  - a scoring-query budget fixed in advance;
  - total wall-clock and cost caps (R&D-Agent about $21 per competition; AIDE under $2 per tabular task).
- Returns: 24h → 72–100h gives only +3 to +6 points, and overfitting grows after about 50h. Prefer more independent seeds or parallel workers over longer runs.
- Prevent early quitting: the harness owns "done"; a JSON checklist of required artefacts that the agent cannot edit (Anthropic harness; PaperBench IterativeAgent).
- Feed back summaries (metrics, hyperparameters, error hints), not raw logs (AIDE). Make the agent estimate runtime first (MLE-bench).
