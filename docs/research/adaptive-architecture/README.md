# Adaptive architecture research

Question: how should the dev agents (scout, architect, planner, builder, reviewer, verifier, lead) handle software architecture in the repos they work in, so that they:

1. bring order to a **messy** repo gradually, without breaking it, abstracting only where it pays;
2. **follow the conventions** of a repo that already has a structure;
3. **never overengineer a small project**: almost no rules and no abstractions while it is small, more structure only as it grows?

Two researcher tasks, run through agentbus from a desktop session on 2026-12-10:

- [report-architecture-by-size.md](report-architecture-by-size.md) ([sources](sources-architecture-by-size.md)): YAGNI, Design Stamina, monolith first, the wrong abstraction, vertical slices; strangler fig, branch by abstraction, parallel change, preparatory and opportunistic refactoring, characterization tests; fitness functions and guardrails with baselines; ARCHITECTURE.md, ADRs, AGENTS.md, repo maps. Task `t_a362a6d7`, $1.80, citation accuracy 93.5%.
- [report-agents-and-conventions.md](report-agents-and-conventions.md) ([sources](sources-agents-and-conventions.md)): convention files (AGENTS.md, CLAUDE.md, Copilot, Windsurf, Aider) and the one controlled study of them; repo maps and codebase wikis; LLM refactoring benchmarks (RefactorBench, SWE-Refactor, MANTRA, RefactoringMirror); overengineering (Anthropic's guidance, SlopCodeBench, Spec Kit); architecture-aware multi-agent setups. Task `t_e946a865`, $2.07, citation accuracy 96.5%.

## What the research says

- **No source gives size thresholds.** Nobody publishes LOC, file, contributor or entity counts for when to add layers, DI, ports and adapters, DDD or slices, and no source has a tiered model. The only number is matklad's "ARCHITECTURE.md pays off from about 10k lines". So a project's tier must come from **observable signals** (duplication that recurs, smells, change hotspots, tests, documented boundaries), with size as one signal among them, and the tiers below are this repo's own synthesis.
- **Build only what is needed now; structure that makes change easier is not speculative.** YAGNI excludes refactoring and tests (Fowler). Duplication is cheaper than the wrong abstraction; undo a bad one by inlining it and re-extracting (Metz). Rule of three as a minimum, not a trigger. Start as a modular monolith (Fowler). Vertical slices start as transaction scripts and grow patterns when smells show (Bogard).
- **Restructure in steps that keep the build green.** Characterization tests first on untested code (Feathers); one hat at a time, refactoring apart from behaviour change; preparatory refactoring ("make the change easy, then make the easy change"); expand, migrate, contract for breaking changes; branch by abstraction or strangler fig for big replacements; pick where to clean by hotspot (change frequency times size, Tornhill), not by overall ugliness.
- **Agents fail at compound refactoring, and tests alone do not catch it.** RefactorBench: agents 22% vs humans 87% on multi-file tasks. SWE-Refactor: 82.6% on atomic, 39.4% on compound refactorings, and agents passed tests with empty methods. About 7% of LLM refactorings changed behaviour. What helps: name the refactoring type (15.6% to 52.2% to 86.7% detection), one atomic refactoring per step with a checkpoint, never edit tests, verify that the named refactoring happened (AST, RefactoringMiner), replay through an IDE engine where one exists (94.3%, no buggy result survived).
- **Models overengineer, and prompts slow it but do not stop it.** Anthropic says Opus 4.5/4.6 add extra files, unneeded abstractions and unrequested flexibility, and gives an "Avoid over-engineering" block. SlopCodeBench: agent code is 2.3x more verbose, erosion rises in 77% of runs; quality prompts cut the starting level by up to a third but not the rate of decline. So conventions need **deterministic checks**, not more prose.
- **Convention files help little; short, non-obvious, verifiable rules help most.** The ETH Zurich study (Feb 2026): context files did not generally raise success and cost 20% more; LLM-written ones slightly hurt, human-written ones gave about +4 points; directory overviews did not help agents find files; agents do follow the rules in them. Claude Code's docs say the same: under 200 lines, concrete wording, procedures in skills.
- **Guardrails can be added to a messy repo without breaking CI.** dependency-cruiser (`--baseline`, `--baseline-mode shrink-only`), ArchUnit `freeze`, and ESLint bulk suppressions record today's violations and fail only on new ones; the baseline only shrinks. This is the ratchet that lets order grow gradually.
- **No evaluated "conventions keeper" or "refactoring agent" exists.** Architect/editor splits (Aider), spec tools (Kiro, Spec Kit) and MetaGPT exist; none measures an architecture-keeping role. The cheaper path is skills for the existing agents.

## What the system has today

- `planner` sizes **changes** (trivial to large) for `adaptive-change`; nothing sizes the **project**.
- `scout` and `architect` read `CLAUDE.md`/`AGENTS.md` and call `repo_outline` (folder counts, key files) and `repo_commands`; nothing records the conventions or the architecture they find, so every task rediscovers them.
- `reviewer` has lenses `correctness`, `spec-and-rules`, `tests`, `ml-leakage`; none looks at scope or unneeded abstractions. No agent prompt mentions overengineering, conventions or refactoring method.
- Memory ([ADR 0125](../../decisions/0125-scoped-agent-memory.md)) is per agent, scoped by role and project. A fact about a repo that every dev agent needs (its tier, its layering rules) would have to be learned and stored seven times.
- Skills live in each agent's folder; shared skills were deferred "until two agents need the same skill" ([ADR 0085](../../decisions/0085-agent-events-shared-code.md)). The method here is needed by at least five agents.
- `verifier` runs the checks it is given; nothing gives it architecture checks or a diff budget.

## Proposed components

Ordered by evidence and by cost. Each would get its own ADR when built.

### 1. Project tier, from signals (new)

Four tiers, chosen from signals, never from LOC alone:

| Tier | Signals (any that fit) | What agents do |
|---|---|---|
| **T0 small** | few files, one author, no CI or a single test file, no docs of structure | Minimal change. No new layers, interfaces, DI, config systems or folders. Duplication allowed; extract on the third copy only when the shape is clear. Tests for what changed. |
| **T1 growing** | several features, recurring duplication or smells, tests exist | Organise by feature; an interface only at a real seam (external dependency, test boundary, second implementation). Inline-and-re-extract a fighting abstraction. |
| **T2 structured** | documented modules or layers, CI, linters, ARCHITECTURE.md/ADRs, roughly 10k+ lines | Follow the existing conventions: copy the nearest similar code. New boundaries need a decision record in that repo. Boundary checks with a baseline. |
| **T3 tangled** | big but no tests where changes land, cycles, hotspots, mixed patterns | Characterization tests at the change point first. One named refactoring per commit. Clean only the hotspot being worked on, plus a roadmap of larger moves (expand/contract, branch by abstraction, strangler). Freeze existing violations in a baseline. |

A small repo that grows moves up a tier when its signals change. That is how "small projects stay simple, growing projects get conventions" happens without anyone deciding a size up front.

### 2. `repo_profile` code tool (new, extends `shared/repo.ts`)

Deterministic signals, cheap, no model: file and line counts by language, test folders and test-to-code ratio, CI and linter/formatter configs, presence of `CLAUDE.md`/`AGENTS.md`/`ARCHITECTURE.md`/ADRs, git age, contributors, churn hotspots from `git log` (Tornhill's change frequency times size), and dependency cycles where a tool is installed (madge, dependency-cruiser). It returns the signals and a **suggested** tier; the scout confirms or overrides it with a reason.

### 3. Shared project profile (new store)

One file per repo that every dev agent's prompt includes when its turn's workspace is that repo: `data/projects/<key>/PROFILE.md`, keyed like project memory ([ADR 0125](../../decisions/0125-scoped-agent-memory.md)). Short (under about 60 lines, following the ETH study): the tier and its signals, the conventions to copy (with an example path each), the boundary rules (each tied to a check when one exists), and the restructuring roadmap for T3. Written by the scout through a gated tool, revised when the tier changes; the human can edit it. Outside the target repo, like memory, so agents never commit generated convention files into someone's project; the architect may **propose** an `AGENTS.md` or `ARCHITECTURE.md` for the human to accept.

Per-agent project memory stays for agent-specific lessons (`known-mistakes`, commands that differ from `repo_commands`).

### 4. Shared skills (loader work deferred in ADR 0085, now needed)

A `skills/` folder at the root, attached with `shared_skills:` (or the existing `skills:` resolving there too), loaded as a second local plugin and gated like own skills:

- `architecture-fit`: the tier table, YAGNI with its refactoring exception, rule of three with Metz, Anthropic's minimal-scope block, "justify each new file, layer or abstraction in one line". Scout, architect, planner, builder, reviewer.
- `follow-conventions`: find the nearest similar code and copy its shape, naming, error handling and test style; read linter and formatter configs as rules; a written rule beats a guessed one. Architect, builder, reviewer.
- `incremental-restructure`: characterization tests, seams, the named-refactoring catalogue, one refactoring per commit, never edit tests, expand/migrate/contract, branch by abstraction, strangler fig, hotspot first, a Mikado-style roadmap. Architect, builder, verifier.
- `architecture-guardrails`: add a boundary check with a baseline (dependency-cruiser, ESLint suppressions, import-linter, ArchUnit freeze) only from T2, with fix hints in the error message. Architect, builder.

### 5. Reviewer lens `scope-and-abstraction` (small change)

A fifth lens on `reviewer`, run always: new files, layers, interfaces, config options or dependencies the task did not need for the project's tier; changes beyond the request; duplication that has reached three copies with a clear shape (in T1+). The tier comes from the profile.

### 6. Verifier checks: diff budget and refactoring proof (small change)

For a refactoring step: the build and the unchanged tests pass, test files are untouched, and the named refactoring is visible in the diff (moved or renamed symbols, no behaviour lines). For any step: new-file count and diff size against the plan, and the repo's boundary check in shrink-only mode when the profile names one.

### 7. Workflow `restructure` (new, adaptive)

For a T3 repo or an explicit "put order in this repo" request, run by `lead`: scout profiles and finds hotspots; architect writes the roadmap (small steps, each leaving the repo green, each a named refactoring or an expand/contract phase) and the human approves it; then per step `builder` makes it and `verifier` checks it (a verification loop); the roadmap in the profile records progress so later tasks continue it. Feature tasks in T3 also do at most one small cleanup in the hotspot they touch (opportunistic refactoring).

### A dedicated agent?

Not now. No source evaluates one, and every added agent multiplies cost and loses context between hand-offs ([ADR 0120](../../decisions/0120-adaptive-workflows.md)). The judgement belongs with the scout (profile), the architect (roadmap, conventions in specs), the reviewer (scope lens) and the verifier (checks), given the shared skills. Revisit if the architect's specs and the restructuring roadmaps start to compete for its turns, or if a real `restructure` run shows the roadmap needs an owner between tasks.

### Prolog

Nothing new at first: the profile and skills are prompts, the checks are commands. Later, `project_tier/2` facts could restrict structural moves (renaming or moving modules) in T2/T3 to tasks with an approved roadmap step.

## Suggested order

1. Shared skills loader, the four skills, the reviewer lens. Prompt-only for the agents; cheapest, and the minimal-scope rules apply at once. **Built** ([ADR 0127](../../decisions/0127-shared-skills-architecture-fit.md)).
2. `repo_profile` and the shared profile, included in dev agents' prompts.
3. Verifier checks (diff budget, refactoring proof, baseline boundary checks).
4. The `restructure` workflow, then a real run on a messy repo and on a small one, with cost and diff size compared to today.

## Open questions

- Profile outside the repo (proposed) or as an `AGENTS.md` the agents maintain inside it?
- Shared skills as a root `skills/` folder with its own field, or `skills:` names resolving to the agent folder first and the root second?
- The tier boundaries are this repo's synthesis; the first real runs should check that a small repo really gets no new abstractions and that a T2 repo's diffs copy its existing patterns.
