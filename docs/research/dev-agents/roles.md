# Focused agent roles for solo-dev software work: desk research (2026-12-08)

Scope: which roles measurably help (speed + accuracy), how to split and coordinate them.
Excluded (covered elsewhere): MAST, MetaGPT, CAMEL, AutoGen/ChatDev, Anthropic "Building effective agents",
"multi-agent research system", "effective context engineering", frontmatter comparisons.

Legend: **[read]** = primary page fetched and read; **[snippet]** = search results / secondary only.

---

## 1. Anthropic: Claude Code guidance and published agents

### 1.1 Claude Code best practices — https://code.claude.com/docs/en/best-practices [read]
(The old URL anthropic.com/engineering/claude-code-best-practices now 308-redirects here. The 2025 version's
"explore → plan → code → commit" and "write tests, confirm they fail, code until pass" recipes are no longer
spelled out on this page; the current page reframes them as "spec + check + fresh reviewer".)
- Two failure modes named: Claude built the wrong thing (missing context), and Claude "said it was done and it
  wasn't" because "it had no way to check its own work". Fix: "Give Claude something it can run that comes
  back pass or fail" (test file, build exit code, linter, fixture diff, screenshot).
- Spec first: "Interview me until you could write the spec, then write it to SPEC.md", then "start a fresh
  session to build from it" — clean context plus a written definition of done; the same SPEC.md is what the
  reviewer checks against.
- Three strengths of "done" check: in-prompt ("keep going until tests pass"), `/goal` (a separate model checks
  the condition after every turn), and "by someone who didn't write the code": `/code-review` runs "in a fresh
  subagent that never saw your conversation. It isn't swayed by the reasoning that produced the code."
- Reviewer prompt guidance: review the diff "against SPEC.md ... report gaps that affect correctness and skip
  style". Warning: "A reviewer that's asked to find problems will always find *something*. If you fix every
  finding, you end up with extra abstraction layers and tests for cases that can't happen."
- Subagents pay off for exactly three things: keeping long output (test runs, wide searches) out of the main
  context; "a reviewer that hasn't seen how the code was written"; fewer tools (read-only reviewer with
  `tools: Read, Grep, Glob`, enforced by the harness). Cost: tokens, and sometimes time — "a fresh subagent
  first has to gather context ... it can end up *slower*".
- Explicitly retired advice: "Delegate to a subagent for a better answer — Handing the same task to a subagent
  doesn't make the answer any better. A fresh reviewer does help, because it hasn't seen your reasoning."
  Same model on same task = "parallelism or a fresh pair of eyes ... but not a smarter answer". Use Haiku for
  simple subagent jobs (collect importers, check links).
- Parallel writers: give each its own worktree ("so the edits can't collide"); `/batch` splits a mechanical
  change into 5–30 units, one worktree + PR each. "A second session is also the easiest independent reviewer."
- Unattended runs need three answers: what done looks like (goal/spec/failing test), can it check its work
  (tests, Stop hook, review), what may it touch (permissions, worktree, one branch).

### 1.2 Agent teams — https://code.claude.com/docs/en/agent-teams [read]
- Strongest uses: research and review; new modules each owned by one teammate; debugging with competing
  hypotheses; cross-layer work (frontend/backend/tests each owned by a different teammate).
- "For sequential tasks, same-file edits, or work with many dependencies, a single session or subagents are
  more effective." "Two teammates editing the same file leads to overwrites. Break the work so each teammate
  owns a different set of files."
- Size: "Start with 3-5 teammates"; "Three focused teammates often outperform five scattered ones";
  5–6 tasks per teammate; tasks sized as "a function, a test file, or a review".
- "Start with research and review ... tasks that don't require writing code" before parallel implementation.
- Parallel review rationale: "A single reviewer tends to gravitate toward one type of issue at a time" —
  split by lens (security / performance / test coverage). Debugging: adversarial teammates counter anchoring.
- Quality gates as hooks (`TaskCompleted`, `TeammateIdle` exit 2 = keep working); leads also "stop early".

### 1.3 /code-review (bundled) — https://code.claude.com/docs/en/code-review-local [read]
- Runs as a background forked subagent with its own context; reports file, one-sentence summary, category.
- Effort trades coverage for confidence: `low` = fewest, most confident findings; up to `max` broader.
  Default finding cap 32. `--fix` applies findings; `/simplify` = cleanup only; `/verify` = run the app.
- Follows CLAUDE.md and REVIEW.md (review-only rules).

### 1.4 Anthropic plugins (github.com/anthropics/claude-plugins-official, `plugins/`) [read, source files]
**feature-dev** (`/feature-dev`, 7 phases: discovery → exploration → clarifying questions → architecture →
implementation → quality review → summary). All three agents are read-only (Glob/Grep/Read/WebFetch…), `model: sonnet`.
- `code-explorer`: traces a feature entry→storage; returns entry points with file:line, execution flow, key
  components, dependencies, and "a list of files ... absolutely essential". Run 2–3 in parallel, each a
  different angle; the main agent then reads those files itself.
- `code-architect`: returns one "decisive" blueprint: patterns found (file:line), decision + rationale,
  component design, implementation map (files to create/modify), data flow, build sequence checklist.
  Run 2–3 in parallel with different biases (minimal change / clean architecture / pragmatic); main agent
  recommends, human picks. "DO NOT START WITHOUT USER APPROVAL."
- `code-reviewer`: confidence 0–100 per issue, "Only report issues with confidence ≥ 80", grouped
  Critical/Important. Run 3 in parallel by lens (simplicity/DRY, bugs/correctness, conventions); human
  decides fix now/later. **Only the main agent writes code.**
**code-review** (`/code-review` PR command): haiku gate (closed/draft/trivial/already reviewed) → haiku finds
  relevant CLAUDE.md paths → sonnet summarises PR → 4 parallel reviewers (2 sonnet CLAUDE.md compliance, 2 opus
  bug scanners, diff-only) → **one validator subagent per flagged issue** (opus for bugs, sonnet for rules) →
  drop unvalidated → post. "False positives erode trust"; explicit false-positive list (pre-existing issues,
  linter-catchable, nitpicks, general "lack of tests" unless CLAUDE.md requires).
**pr-review-toolkit** (`/review-pr [aspects]`): `code-reviewer` (opus, ≥80 confidence, Critical 90–100 /
  Important 80–89), `pr-test-analyzer` (behavioural coverage gaps rated 1–10; flags tests that test
  implementation), `silent-failure-hunter` (catch blocks, swallowed errors, fallbacks), `comment-analyzer`
  (comment rot), `type-design-analyzer` (invariants), `code-simplifier` (after passing review). Selected by
  what changed; sequential by default, parallel on request; aggregate into Critical/Important/Suggestions/Strengths.
**claude-security**: many narrow stages (scan-inventory, scan-researcher, scan-verifier, patch-generator,
  patch-verifier, finding-explainer) — every generator stage paired with a verifier stage.

## 2. Coding-agent architectures with evidence

### 2.1 Cognition, "Don't Build Multi-Agents" — https://cognition.com/blog/dont-build-multi-agents [read]
- Principles: "Share context, and share full agent traces, not just individual messages"; "Actions carry
  implicit decisions, and conflicting decisions carry bad results."
- Flappy Bird example: parallel subagents (background, bird) build mismatched pieces even with the task text.
- Recommends a single-threaded linear agent; for long tasks a compression model for history.
- Cites Claude Code: subagents "never do work in parallel" with the main writer and are limited to answering
  well-defined questions, not writing code — investigative work stays out of the main history.
- Edit-apply (big model plans, small model rewrites file) was a 2024 workaround; now one model decides and applies.

### 2.2 Aider architect/editor — https://aider.chat/2024/09/26/architect.html [read]
- Architect model describes the solution; Editor model turns it into file edits.
- Every pair beat its solo baseline: o1-preview 79.7% → 85.0% (with o1-mini or DeepSeek editor);
  Sonnet 77.4% → 80.5% (Sonnet+Sonnet); GPT-4o 71.4% → 75.2%; o1-mini 61.1% → 71.4%; 4o-mini 55.6% → 60.2%.
- Gain is largest for reasoning models weak at edit formatting; 2024-era, single-file edit benchmark.

### 2.3 Agentless — https://arxiv.org/abs/2407.01489 [read, abstract]
- Fixed pipeline: localization → repair → patch validation; the LLM does not choose actions.
- SWE-bench Lite 32.00% (96 fixes) at $0.70/issue — best open-source result and cheapest at the time.
- Found SWE-bench Lite issues with leaked patches or misleading descriptions → built Lite-S.
- Claim: a simple interpretable pipeline is an overlooked strong baseline.

### 2.4 SWE-agent — https://arxiv.org/abs/2405.15793 [read, abstract]
- Agent-computer interface (ACI) designed for LMs (file viewer, edit, search, run tests) — "LM agents are a
  new kind of end user". 12.5% pass@1 SWE-bench, 87.7% HumanEvalFix (2024 SOTA). Ablation numbers not read.

### 2.5 mini-swe-agent — https://github.com/SWE-agent/mini-swe-agent [read]
- ~100 lines for the agent; bash only, no tool-calling API; linear history (trajectory == prompt);
  stateless `subprocess.run` per action. ">74% on SWE-bench Verified".
- Lesson: as models improved, special tools/interfaces became unnecessary — "100x simpler ... nearly as well".

### 2.6 OpenHands critic — https://openhands.dev/blog/sota-on-swe-bench-verified-with-inference-time-scaling-and-critic-model [read]
- 1 trajectory 60.6% → 5 rollouts + trained critic picks one 66.4% on SWE-bench Verified (log-linear in attempts).
- Critic: Qwen2.5-Coder-32B + regression head, TD-trained on "all tests pass" reward (γ=0.99).
- Trained critic beat prompt-based reranking by an existing LLM. Selection among N candidates is where a
  verifier role earns its cost.

### 2.7 Cursor, "Scaling long-running autonomous coding" — https://cursor.com/blog/scaling-agents [read]
- Flat peers with locks: "Twenty agents would slow down to the effective throughput of two or three".
  Optimistic concurrency: agents became risk-averse; "No agent took responsibility for hard problems".
- Working design: planners (spawn sub-planners) → workers (one task, no cross-worker coordination, push) →
  judge decides continue/stop per cycle; each cycle restarts fresh to fight drift.
- Results: browser from scratch ~1 week, >1M LoC, hundreds of workers on one branch with few conflicts;
  Solid→React migration +266K/−193K over 3 weeks "still needed careful review"; 25x faster renderer merged.
- An **integrator** role (QC + conflict resolution) "created more bottlenecks than it solved" — removed.
  Model per role matters (GPT-5.2 better planner than GPT-5.1-Codex). "The prompts matter more."
- Follow-up "Towards self-driving codebases" (cursor.com/blog/self-driving-codebases) [snippet]: the executor
  was overloaded with responsibilities.

### 2.8 Anthropic, "Building a C compiler with a team of parallel Claudes" — https://www.anthropic.com/engineering/building-c-compiler [read]
- 16 agents, no orchestrator: each in Docker with a clone; claim work by lock file in `current_tasks/`, git
  push/pull for sync; merge conflicts frequent but handled.
- Specialised standing roles beside feature workers: dedup, performance, generated-code quality, Rust-design
  critic, documentation.
- "Verifier must be nearly perfect" or Claude solves the wrong problem. Harness built for the model: few lines
  of output, logs to files, `ERROR` tags, `--fast` deterministic sample per agent; CI added late to stop regressions.
- Parallelism worked on independent failing tests; on one monolithic task (Linux kernel) all 16 hit the same
  bug and overwrote each other until GCC was used as an oracle to partition the work.
- ~2,000 sessions, 2 weeks, 2B in / 140M out tokens, <$20k, 100k-line Rust compiler, ~99% on suites.

## 3. Evidence on reviewer / verifier / test-writer roles

### 3.1 RovoDev Code Reviewer (Atlassian, ICSE 2026) — https://arxiv.org/html/2601.01129v2 [read, first 100k chars]
- Pipeline: Claude 3.5 Sonnet zero-shot generator → GPT-4o-mini LLM-judge factual filter → ModernBERT
  actionability classifier (trained on ~5 months of "did this comment lead to a code change").
- ~2,000 repos, 54k+ comments (2.1/PR), 5,500+ engineers, June 2024–June 2025.
- 38.7% of bot comments led to a code change vs 44.45% for human comments.
- Median PR cycle time 20.73h → 14.35h (−31%); human comments/PR 4.45 → 2.87 (−35.6%); observational.
- Ablation: actionability filter had the largest effect (+15–20 pts alignment); the LLM-judge filter had
  "minimal effect". Review guidelines in the prompt +~5 pts; persona/CoT/Jira +1–3 each.

### 3.2 Automated Code Review In Practice (ICSE-SEIP 2025) — https://arxiv.org/abs/2412.18531 [snippet]
- Qodo-based PR agent in industry; 73.8% of comments "resolved" (coarse label); 4,335 PRs, 1,568 reviewed.
- PR closure time rose 5h52m → 8h20m — bot review can slow the loop.

### 3.3 "Are LLMs Reliable Code Reviewers?" (Jin & Chen, 2026) — https://arxiv.org/abs/2603.00539 [read, abstract]
- LLMs "frequently misclassify correct code implementation as non-compliant or defective".
- More elaborate prompts (explanations + proposed fixes) raise the misjudgment rate.
- Proposed fix: verify a review finding by running the original and the reviewer's proposed fix against tests
  (fix-guided verification) — i.e., findings must be checked by execution, not trusted.

### 3.4 Cross-Context Review (Song, 2026 preprint) — https://arxiv.org/abs/2603.12123 [read, abstract v2]
- 30 artifacts, 150 injected errors. F1: fresh-session review 28.6%, same-session 27.1%, repeated
  same-session 21.7%, context-aware subagent 23.8%.
- "A second review helps only when it happens in a fresh session" (vs repeated self-review, p=0.004).
  v2 concedes fresh vs single self-review / subagent not significant across runs. Weak, single-author.
- [snippet] Related: "self-correction blind spot" (Tsui 2025) — models fix errors presented as external input
  but miss the same errors in their own output.

### 3.5 AgentCoder — https://arxiv.org/abs/2312.13010 [read, abstract]
- Programmer / test designer / test executor. GPT-4: HumanEval 96.3% vs 90.2%, MBPP 91.8% vs 78.9%;
  tokens 56.9K vs 138.2K. Function-level benchmarks only; independent test design + execution feedback.

### 3.6 SWT-Bench (ETH, NeurIPS 2024) — https://arxiv.org/abs/2406.12952 [read, abstract]
- Repair agents write better reproduction tests than dedicated test-generation systems.
- Keeping only patches that turn a self-written failing test green "doubles the precision of SWE-Agent".
- [snippet, 2611.10837 audit] trade-off: ~47.8% precision at ~20% recall — the filter drops most good patches.

### 3.7 Review-bot benchmarks — https://www.greptile.com/benchmarks [snippet], https://www.augmentcode.com/blog/we-benchmarked-7-ai-code-review-tools-on-real-world-prs-here-are-the-results [snippet]
- Greptile (vendor, 50 bugs): Greptile 82%, Bugbot 58%, Copilot 54%, CodeRabbit 44%; false positives ignored.
- Augment (vendor, 7 tools): F-scores ~39–49%; Bugbot 60% precision / 41% recall. Rankings disagree across
  vendors → bot recall ~40–60% with real precision cost; treat as a second pass, not a gate.

### 3.8 METR developer-productivity RCTs — https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/ and https://metr.org/blog/2026-02-24-uplift-update/ [read]
- Early 2025: 16 experienced devs, 246 issues — AI made tasks 19% *longer* (CI +2% to +39%) while devs
  believed +20% faster.
- Late 2025: 57 devs, 800+ tasks: returning devs 18% faster (CI −38%…+9%), new devs 4% faster (−15%…+9%);
  selection effects (devs refuse to work without AI; 30–50% withheld tasks) → likely a lower bound.
- Time measurement breaks when devs run several agents concurrently; perceived speed is unreliable —
  measure your own throughput, not impressions.

## 4. Where multi-agent hurts for coding (synthesis of the above)
- Parallel writers on shared code: overwrites and conflicting implicit decisions (Cognition; agent-teams doc;
  C compiler kernel phase). Works only when work is partitioned by file/test and there is a shared oracle.
- Flat peer coordination via locks collapses throughput (Cursor: 20 agents ≈ 2–3); middle-manager integrator
  roles add bottlenecks (Cursor).
- Context loss at hand-off: a subagent re-gathers context and can be slower (Claude Code docs); delegating
  the same task to a same-model subagent does not improve the answer.
- Reviewers over-report: always find something; elaborate prompts raise false positives (Anthropic; Jin & Chen);
  LLM-judge filters add little (RovoDev); bot review can lengthen PR time (Cihan et al.).
- Recommended instead: one writer per scope (one file set / worktree); read-only parallel helpers for
  exploration and review; verification by execution (tests, build, app run) as the source of truth; restart
  fresh per cycle to avoid drift.

---

## Implications for a roster of dev agents

**Well supported (build these first)**
1. **Single writer / implementer** — one agent owns the edits for a task, in its own worktree. Every source
   converges here. Its "done" is a runnable check, not its own summary.
2. **Explorer / locator (read-only, cheap model, parallel OK)** — returns file:line entry points, flow, and a
   short "files you must read" list; the writer reads them itself. (feature-dev code-explorer, Agentless
   localization, Claude Code Explore, Cognition's "answer well-defined questions".)
3. **Fresh-context reviewer (read-only)** — never saw the writing conversation; reviews diff against the spec;
   confidence ≥80, correctness only, "skip style", capped findings; split by lens only if large. Evidence:
   Anthropic guidance, CCR (weak), self-correction blind spot, RovoDev −31% cycle time.
4. **Finding validator** — one cheap check per finding (re-read code, or run the reviewer's fix against tests)
   before anything reaches the writer/human. Anthropic's code-review plugin does exactly this; Jin & Chen
   recommend execution-based validation. Filtering beats more reviewers (RovoDev actionability filter).
5. **Test/reproduction writer before the fix** — failing test first, separate from the implementer when
   possible; doubles patch precision (SWT-Bench), AgentCoder gains; Anthropic "failing test it has to turn green".
6. **Spec/plan step with human approval** — interview → SPEC.md → fresh build session; architect returns one
   decisive blueprint (or 2–3 options for a big change). Aider shows plan/edit split helps (+3–10 pts) but
   that gain is mostly an edit-format artefact of 2024 models.

**Weak or unproven (defer / keep optional)**
- Parallel implementers on the same code area; integrator/merge-manager agents; flat peer swarms.
- LLM-as-judge "is this correct?" gates without execution (over-criticises correct code; minimal effect).
- Many specialist reviewers by default (comments, types, silent failures): useful lenses, but run only when
  the diff touches that area (pr-review-toolkit selects by what changed).
- Separate "editor" model for applying edits (obsolete with current models).
- Best-of-N + critic selection: real gain (+6 pts) but 5x cost; only for unattended hard bugs.
- Long-running planner/worker/judge hierarchies: proven at Cursor/Anthropic scale with near-perfect test
  oracles; overkill for a solo dev's daily work.

**Hand-off shape**
- Human/orchestrator → (optional) spec interview → SPEC.md.
- Explorer(s) in parallel → short structured report (entry points, flow, must-read files) → writer.
- Test writer → failing test committed → writer implements in its worktree until tests/typecheck/lint pass;
  returns evidence (commands + output), not "all tests pass".
- Reviewer (fresh context, read-only) gets diff + SPEC.md + CLAUDE.md, returns ≤N findings with confidence,
  file:line, why → validator checks each → writer fixes validated ones → human merges.
- Rules: only the writer edits; helpers return summaries, never transcripts; parallelism only for read-only
  work or disjoint file sets/worktrees; a deterministic check (tests/CI hook) has the last word.
