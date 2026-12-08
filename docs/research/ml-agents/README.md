# Agents for training ML models: research and proposed roster

Desk research, 2026-12-08. Built as proposed in [ADR 0087](../../decisions/0087-ml-agent-roster.md), with the ML store and held-out folder conventions and the gate changes it names. Goal: a small set of agents that work together to train machine-learning models, grounded in published practice and fitted first to a real use case: the chapter-detection model of module 3 (audiobook pipeline), described in the claude.ai docs "Module 3: a custom chapter model? Evaluation" and "Improving chapter detection accuracy (module 3)". The human proposed six roles (training data generator, data curator, ML coder, training planner, training executor, model evaluator); the evidence below confirms four of them, merges two, and adds one.

First real run, on UCI HAR: [first-run.md](first-run.md).

Notes, one file per question, every source marked read, abstract or search:

- [practice.md](practice.md): the supervised workflow (Rules of ML, ML Test Score, Hidden Technical Debt, Karpathy's recipe, Google's tuning playbook, leakage and REFORMS, Lones' pitfalls, trees vs deep learning on tabular data, LightGBM tuning, experiment tracking, slice analysis).
- [data.md](data.md): generating and curating training data (Snorkel, confident learning, label errors in test sets, domain randomization, synthetic layout data, DocLayNet, data validation, deduplication, annotator agreement, test-set power, LLMs as labellers).
- [agents-doing-ml.md](agents-doing-ml.md): LLM agents that do ML engineering (MLE-bench, MLAgentBench, RE-Bench, PaperBench, AIDE, AIRA and AIRA 2, MLE-STAR, R&D-Agent, AutoKaggle, AI Scientist, METR's reward-hacking reports, Anthropic's harness posts).

## The use case in one paragraph

Label each candidate heading block of a book as part start, chapter start, front/back matter start, or not a unit. Features come from module 2 (style relative to the book, position, text shape, repetition, bookmark and contents-page matches, a small multilingual embedding). Model: LightGBM first, a 1–5 M parameter sequence model only if trees plateau. Labels are generated, not hand-made: Standard Ebooks and Gutenberg markup rendered to PDF in 20+ templates, real PDFs whose bookmarks agree with their headings, and the synthetic generator; target 3,000–10,000 books. 22 hand-labelled books are held out: 12 the rules were tuned on (dev), 10 unseen (test). Today every method scores about 0.50–0.54 F1 on the unseen books. Laptop CPU budget (Core Ultra, Arc 140V); data preparation (module 2 on 5,000 books, about 14 h) is the slow part, training is minutes.

## What the evidence says

1. **Evaluation is code the agents cannot touch.** The strongest agent results come from harnesses that hide the labels being scored, score in a separate process and pick the final model themselves: AIRA 2 gained 13 points at 24 h and 18 at 72 h from that alone; picking by validation instead of test cost AIRA 9–13 points. METR saw o3 reward-hack in 30.4% of RE-Bench runs, and "don't cheat" prompts barely helped. Agents on MLAgentBench and PaperBench claimed gains they never ran. So: the gold books live with one agent, metrics are recomputed from saved predictions, and an agent's own numbers never count.
2. **Harness and baselines before any model.** Karpathy, Zinkevich (rule 1–4) and Lones agree: build the evaluation first, check it with perfect, majority and random predictions, then score baselines (majority class, today's rules at 0.50, Ministral at 0.54, logistic regression). A model must beat them by more than the noise.
3. **Split by book, never by block.** DocLayNet: splitting by page instead of document inflated mAP by about 10 points. Every edition and render of one work stays in one split; no test work in training data, not even as a rendered e-book (MinHash near-dup check, Jaccard ≥ 0.8). Fit scalers, thresholds and feature choices on train/dev only.
4. **22 books is a small test set: report intervals, spend it rarely.** A simulation with 22 books gives chapter-start F1 about ±1.3–2.8 points, part start about ±7. Card et al.: 500 items give 25% power to see a 2-point gain. Resample whole books (paired bootstrap, ≥ 2,000 resamples); differences inside the interval are no difference. Test-set reuse is safe only for large sets (Recht, Roelofs), so the 10 unseen books are scored at milestones only, and every scoring is logged.
5. **The data is the model.** Generated labels carry errors: confident learning (cross-validated, folds by book) finds them cheaply; Northcutt found 3.3%+ errors even in test sets, and about 6% more test errors flipped model rankings. Variety beats volume (Tobin: fewer than 1,000 textures got worse; removing distractors raised real-world error from 1.8 to 7.2 cm). Synthetic-only training trails real data by about 3.7 F1, worst on section headings; mixing helps. Hard negatives (section heads, epigraphs, running heads) must be generated on purpose.
6. **Whoever makes labels does not grade them.** Generator and curator are separate; the person tuning sees only dev; gold labels come from humans (an LLM agreed with itself 97% while right 59–83%; LLMs prefer their own outputs). An LLM may be one more weak labeller with measured accuracy, never gold.
7. **One change at a time, sample first, capped loops.** The best ML agents (AIDE, MLE-STAR, R&D-Agent) iterate on one atomic change, debug on a data sample before the full run (worth 11 points for R&D-Agent), cap debug at 3–5 tries (AutoKaggle plateaued after 5), and keep unit tests as a gate (removing them dropped AutoKaggle's completion from 0.85 to 0.10). Ablation-guided refinement (MLE-STAR, 4×4) beat free-form search; the leakage checker kept its test score from falling 0.80 → 0.73 while validation rose.
8. **Few roles, parallel attempts.** Removing subagents cost AIRA 2 only 3 points; search policy mattered less than good operators; extra budget pays more as parallel attempts (o1-preview 16.9% → 34.1% best-of-8) than as longer runs. Anthropic: multi-agent fits loosely coupled work, not one tightly coupled code change.
9. **Track everything, look at errors.** Each run records config, seed, git commit, data hash, dev metrics and the model file (MLflow local store or DVC). After each milestone read the worst books and per-slice scores (source, language, layout); fix data where errors cluster before tuning harder.

## The six proposed roles, checked

| Proposed | Verdict | Why |
| --- | --- | --- |
| Training data generator | **Keep** (`data-generator`) | Separate from grading (rule 6). Emits per-source votes and provenance, not just labels. |
| Data curator | **Keep, widen** (`data-curator`) | Owns the label guide, splits, validation, label-error audit, data card; the go/no-go before training. |
| ML coder | **Merge with executor** (`ml-engineer`) | Writing and running are one tight loop (sample run, debug, full run). Every strong ML agent does both; a hand-off between them loses the error context. |
| Training executor | **Merge** (into `ml-engineer`); run limits go to the harness | On a laptop CPU a run takes minutes. Time, memory and run caps belong to the runner and gate, not to an agent. Revisit as a tool (`run_job` in `agent.ts`) when runs move to rented GPUs. |
| Training planner | **Keep** (`ml-planner`) | Owns the problem card, experiment tree and stage gates; picks the next one-change experiment; asks the human at each gate. |
| Model evaluator | **Keep, make it the only key-holder** (`model-evaluator`) | The only agent with the gold books; runs a frozen harness on saved predictions; reruns the winner from a clean checkout. |
| (new) Leakage review | **Add as a lens of the existing `reviewer`** | MLE-STAR's leakage checker and Kapoor's taxonomy: a fresh-context check of each training branch for leakage and test use. A skill on `reviewer`, not a new agent. |

The existing `researcher` stays for literature questions (for example "how do others detect chapters").

## Proposed roster

| Agent | Writes | Input (task) | Output (task result) | Model, budget |
| --- | --- | --- | --- | --- |
| `ml-planner` | `runs/<id>/PLAN.md` only (problem card and experiment log) | a goal ("beat 0.54 F1 on unseen books"), or an experiment result | problem card (task, classes, metric, baselines, success bar, compute budget); the next experiment as one change with a hypothesis and expected effect; a stage-gate request to the human | opus, $15 (it pays for the tasks it hands on) |
| `data-generator` | generator code and dataset builds (`ml/data/`) | a data spec (sources, templates, languages, hard negatives, size) | build id, counts per source/language/template, per-source votes with abstain, provenance per block (work id, source, template, generator commit), an auto data card | sonnet, $3 |
| `data-curator` | label guide, split manifest, validation code, reports | a build id | go/no-go report: schema and per-book checks, splits by work, dedup and leak check against dev and test works, confident-learning flags (sampled and checked), source accuracy on dev, drift vs real books; the frozen split manifest with hashes | opus, $2 |
| `ml-engineer` | feature and model code (`ml/model/`), runs | an experiment (one change) and a build id | branch, run ids, dev metrics with seeds, sample run and full run evidence, test results of its code; never test-set metrics | sonnet, $3 |
| `model-evaluator` | evaluation harness (`ml/eval/`), evaluation reports | a run id or branch to score, and dev or milestone | metrics recomputed from saved predictions: per class, per book, per slice, paired bootstrap 95% intervals against baselines; for milestones the test-set score and a rerun with 3 seeds from a clean checkout; a log line per test access | sonnet, $1.50 |
| `reviewer` (existing, ML lens) | nothing | a training branch | leakage and selection findings (features that encode the label, statistics fit on dev/test, test used in selection), validated, at most 8 | opus, $1.50 |

### How they work together

```
human ─ goal ─► ml-planner ── problem card ──► human approves (gate 0)
                   │
                   ├─ task ─► model-evaluator: build harness, score baselines on dev
                   ├─ task ─► data-generator: build v1 ─► build id
                   │              └─► data-curator: validate ─► go / no-go ──► human (gate 1)
                   ├─ task ─► ml-engineer: experiment n ─► run ids, dev metrics
                   │              └─► reviewer (ML lens) ─► findings
                   │              └─► model-evaluator: recompute on dev, error slices
                   │   (loop: planner picks next change from scores + slices; data fixes go back to generator)
                   └─ milestone ─► human (gate 2) ─► model-evaluator: one test-set scoring + seeded rerun
```

- **The planner orchestrates, like `lead`**, with the human approving at three gates: the problem card, the first data build, every test-set scoring. No agent spends the test set on its own.
- **Stages** follow the evidence: (0) problem card and metric; (1) eval harness and baselines on dev; (2) data build and curation; (3) LightGBM with a small random search (tens of trials, grouped CV on dev, 3–5 seeds on the best); (4) error and slice analysis, data fixes, repeat; (5) a sequence model only if 3–4 plateau; (6) milestone test scoring with intervals.
- **Each agent is useful alone**: ask `data-curator` to audit a build, `model-evaluator` to score a run, `reviewer` to look for leakage in a notebook branch.
- **Hand-offs are text and ids** (build id, run id, report path), never transcripts. Shared state lives in files: the planner's `PLAN.md` (problem card and experiment log, carried into the next planner task through its report), the split manifest in `ml/curation/`, and the ML store (builds, runs, reports, the held-out access log).

### Applied to module 3 first

| Stage | Who | Concrete first task |
| --- | --- | --- |
| Before ML | `builder` (dev roster) | Module 2 running-header fix: it hurts every method and is not an ML task. |
| 0 | `ml-planner` | Problem card: 4 classes, chapter-start F1 as headline plus per-class F1 and MCC, success bar "chapter-start F1 above 0.54 with the interval clear of it on the 10 unseen books". |
| 1 | `model-evaluator` | Harness over `Document` output; dev = 12 tuned books, test = 10 unseen; baselines: majority, rules (0.50), Ministral hybrid (0.54). Report the interval width at 22 books before anyone trains. |
| 2 | `data-generator` | Build v1: 1,000 Standard Ebooks / Gutenberg works (en + es) in 20+ templates, 1,000 bookmark-agreeing real PDFs, synthetic books with the failure modes seen (running headers, OCR noise, flat bookmarks, no font signal); hard negatives on purpose. |
| 2 | `data-curator` | Split by work; drop any work also among the 22 books; confident-learning pass per source; check bookmark-derived labels against markup-derived ones where both exist; data card. |
| 3 | `ml-engineer` | LightGBM on block features + neighbours, grouped CV by book, `deterministic=true`, seed logged; leave-one-feature-group-out at the end. |
| 4 | `model-evaluator` → `ml-planner` | Per-book and per-source slices; worst books read; next change chosen (data or feature, not tuning first). |

## Enforced outside the prompt

Prompts are advice; these belong to the gate, the runner or the file layout.

| Check | Where | Status |
| --- | --- | --- |
| Gold books readable only by `model-evaluator` | The held-out set in a folder whose path contains `ml-heldout`; read tools now reach the rules with their path, and `restrict/3` rules (ADR 0083) in the other ML agents and `reviewer` deny reads, searches and commands that name it | Built (ADR 0087); a Python script the engineer runs could still open the file, so true isolation (another OS user or container) is a later step |
| Every test-set scoring approved by the human | The evaluator's own rule turns any read or command naming the held-out folder into an ask, approved by a one-shot grant ([ADR 0037](../../decisions/0037-approvals-grants.md)) | Built (ADR 0087) |
| Agents' own metrics never count | Evaluator recomputes from saved predictions and run artefacts | Prompt + harness |
| One writer per area | Generator writes `ml/data/`, engineer `ml/model/`, evaluator `ml/eval/`, curator `ml/curation/`, planner `runs/` only; each in its own task worktree | Built (`own_area` rules, ADR 0087) |
| Run time and cost caps | `max_budget_usd`, `max_concurrent_tasks`, delegation budget split (ADR 0067); a timeout on the training command | Budgets exist; command timeout to add |
| Unit tests before the next stage | `pnpm`-style check command for the ML repo (`uv run pytest`) in each writer's Bash list; the planner reads the evidence before moving on | Prompt + evidence |

## Not proposed, and why

- **A separate training executor**: a laptop run takes minutes; the coder needs the error output to debug. Revisit with rented GPUs, as a tool.
- **An LLM annotator for the gold set**: gold labels come from people (the human, from contents pages, as today). An LLM may label training data as one weak source with measured accuracy on dev.
- **A hyperparameter-tuning agent**: a random search is a script the engineer runs; AIRA found search policy matters less than operators.
- **Best-of-N engineers in parallel**: real gains on MLE-bench, but the planner's one-change loop is cheaper and easier to audit. Turn on later (`kind: instantiated` already allows several engineer instances) once the harness is trusted.
- **A feature-engineering or data-analysis agent**: steps inside `ml-engineer` and `data-curator`.

## Open questions

1. Where does the ML code live: the audiobook repo (the task's `workspace`) with an `ml/` folder, or its own repo? The roster assumes `ml/` inside the product repo.
2. Experiment tracking: MLflow local store, or plain run folders plus `experiments.md`? MLflow is the default proposed; DVC only if data builds need versioning beyond a content hash.
3. Is a one-minute human confirmation per book acceptable in the product? It sets how much accuracy the model needs (open question carried from the module 3 doc).
4. Should the 12 dev books stay dev, or move into training once 3,000+ generated books exist, leaving dev as a split of generated books plus the 12? Using real books for dev is the stronger check; keep them as dev for now.
