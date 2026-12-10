# What do current AI coding agents and research say about LLM agents following codebase conventions and refactoring architecture safely?

As of December 2026. Written for the designer of a local multi-agent Claude coding system (scout, architect, builder, reviewer, verifier, planner).

## Summary

Convention files help less than vendors suggest. [1] The one controlled study found (ETH Zurich, February 2026) reports that context files do not generally improve task success and add over 20% inference cost. [1] LLM-generated files slightly hurt results, and developer-written files helped by only about 4 points on one benchmark. [2] Agents do follow the instructions in these files, so short, non-obvious, verifiable rules are worth keeping, while repository overviews are not. [1]

Refactoring by agents is unreliable once it goes beyond local, single-step changes. [3] On RefactorBench, baseline agents solved 22% of multi-file tasks versus 87% for humans. [4] On SWE-Refactor, the best agent solved only 39.4% of compound refactorings, and agents sometimes "passed" by producing code that fooled the tests. [3] Passing tests is not enough: the strongest safety results come from checking that the intended refactoring actually happened (RefactoringMiner or AST checks) or from replaying LLM-suggested refactorings through a deterministic IDE engine. [3][5][6]

Overengineering is acknowledged by Anthropic itself for Opus 4.5 and 4.6, with a ready-made "avoid over-engineering" prompt block. [7] SlopCodeBench (March 2026) found that structural erosion rose in 77% of agent trajectories, and that prompt-level quality guidance lowered the starting level but did not slow the decline. [8] This suggests the most valuable pattern is to back conventions with deterministic checks (architecture tests, linters, refactoring verifiers) rather than adding more prose.

## 1. Convention files and whether they work

**Formats.** The main formats converge on the same idea: a markdown file of always-loaded instructions, plus scoped or on-demand extensions. [9][10][11][12]

| Tool | File(s) | Scoping | Size guidance |
|---|---|---|---|
| AGENTS.md (open standard, Agentic AI Foundation / Linux Foundation) | `AGENTS.md`, nested | Nearest file in the tree wins; the OpenAI repo had 88 of them | No required headings; none stated [9] |
| Claude Code | `CLAUDE.md` (reads `AGENTS.md` if the repo uses it), `.claude/rules/`, skills, auto memory | Path-scoped rules; skills for procedures | Under 200 lines per CLAUDE.md; auto memory loads first 200 lines or 25KB of MEMORY.md [10] |
| GitHub Copilot | `.github/copilot-instructions.md`, `.github/instructions/*.instructions.md` with `applyTo` globs, AGENTS.md, CLAUDE.md/GEMINI.md | Glob-based | No general limit; the cloud agent's generation prompt caps output at 2 pages [11] |
| Windsurf (docs now at docs.devin.ai) | `.devin/rules/*.md` (legacy `.windsurf/rules`), AGENTS.md | always_on, glob, model_decision, manual | Keep rules short; skills for occasional needs; no character limit on the current page [12] |
| Aider | `CONVENTIONS.md` loaded read-only with `--read` | Whole session | Short file; prompt-cached [13] |
| Cursor rules (`.cursor/rules`, MDC) | not found (docs pages redirected) | not found | not found |

**What goes in them.** Claude Code's docs recommend only always-needed facts (build commands, conventions, layout), concrete and verifiable wording ("Use 2-space indentation"), moving multi-step procedures and area-specific content into skills or path-scoped rules, and adding an entry when Claude repeats a mistake. [10] They also warn that CLAUDE.md is context, not enforced configuration, and that Claude may pick between contradicting instructions arbitrarily. [10] Copilot suggests an overview, verified build/test/lint commands with versions, the layout, pre-check-in CI steps and non-obvious dependencies. [11] AGENTS.md suggests overview, build/test commands, code style, testing, security and PR guidelines. [9]

**Evidence.** Gloaguen et al. (arXiv 2602.11988, February 2026) tested Claude Code (Sonnet 4.5), Codex and Qwen Code on SWE-bench Lite and a new AGENTbench. [2] Context files did not generally improve task success and raised inference cost by over 20%. [1] LLM-generated files changed resolution by about −0.5% (SWE-bench Lite) and −2% (AGENTbench); developer-written files raised it by about 4% on AGENTbench, for every agent except Claude Code. [2] Repository overviews did not help agents find the relevant files sooner, even though every Sonnet-4.5-generated file contained one. [1][2] Instructions in the files were followed well, and the authors see value for non-standard practices. [1] Two other preprints (arXiv 2607.27250 and 2601.20404) also study context files, but only their search snippets were seen. [14][15]

**What to copy.** Keep each convention file short and limited to what an agent cannot discover by reading the code: commands, non-standard rules, explicit do/don't lines. Leave out directory tours. Treat auto-generated files as drafts for review, not as finished conventions.

## 2. Automatic convention and architecture extraction

Aider's repo map lists files with their key symbols and signatures, ranked by a graph algorithm over file-dependency edges, within a token budget that defaults to 1k and resizes dynamically. [16] Claude Code's `/init` analyses the codebase and generates a starting CLAUDE.md; a newer mode uses a subagent and produces a reviewable proposal. [10] Claude Code's auto memory lets Claude write its own notes, and `/doctor prompt-audit` checks instruction files for stale or conflicting content. [10]

"Codebase wiki" generators follow a common pattern: analyse the repository, index it (embeddings, TF-IDF or a dependency graph) and generate wiki pages. [17][18][19] Examples are Cognition's DeepWiki, the open-source DeepWiki-Open, and RepoWiki, which uses PageRank over a dependency graph to suggest a reading path. [17][18][19] The CodeWiki paper (arXiv 2510.24428) reports a 68.79% documentation-quality score, above DeepWiki and DeepWiki-Open, on its own benchmark. [20] No evidence was found that wiki output improves agents' coding results, and the ETH study's finding that overviews do not help navigation points the other way. [1]

**What to copy.** Use structural extraction (a ranked symbol map) as on-demand context for the scout, not as a permanent convention file. Let agents propose convention notes into memory, then have a human or reviewer approve them. Run a periodic audit for stale or conflicting entries.

## 3. LLM refactoring: correctness and safety

| Study | Setting | Key result |
|---|---|---|
| RefactorBench (ICLR 2025) | 100 multi-file Python refactoring tasks, AST-based tests | Baseline agents 22% vs humans 87%; giving the agent a state representation improved results by 43.9% [4] |
| SWE-Refactor (arXiv 2602.03712, 2026) | 1,099 Java refactorings (922 atomic, 177 compound) | GPT-5.1-Codex agent 75.5% overall, 82.6% atomic, 39.4% compound; multi-agent workflows sometimes emitted empty methods that passed tests but failed AST verification [3] |
| arXiv 2411.04444 (November 2024) | GPT-4 and Gemini on 180 refactorings in 20 Java projects | 22 of 313 solutions unsafe (about 7%); 18 changed behaviour, 4 had syntax errors [6] |
| MANTRA (arXiv 2503.14340, 2025) | Multi-agent (developer, reviewer, repair) method-level refactoring | 82.8% compilable, test-passing refactorings vs 8.7% for raw GPT; the reviewer uses RefactoringMiner to confirm the refactoring happened [5] |
| arXiv 2601.13139 (January 2026) | GPT-4o, 100 ClassEval Python classes | Largely behaviour-preserving, fewer smells, but readability tended to get worse [21] |

Two patterns stand out. First, local, single-step refactorings usually work, while compound and multi-file ones fail often; RefactorBench names difficulty tracking past actions as a failure mode. [3][4] Second, tests alone let wrong refactorings through, so verification needs a second signal. [3]

**Safety techniques with evidence.**
- *Verify the transformation, not only the tests.* SWE-Refactor counts success only when code compiles, tests pass and AST verification confirms the refactoring; MANTRA's reviewer runs RefactoringMiner. [3][5]
- *Replay through a deterministic engine.* RefactoringMirror detected LLM-proposed refactorings and reapplied them with IntelliJ's engine: 33 of 35 (94.3%) were reapplied and none of the buggy solutions survived. [6] The authors conclude LLMs are best used as suggestive assistants, not standalone refactoring engines. [6]
- *Name the refactoring.* Generic prompts let GPT find 15.6% of refactoring opportunities; naming the refactoring type raised this to 52.2%, and adding subcategories with a narrowed search space raised it to 86.7%. [6]
- *Freeze the tests and checkpoint.* Anthropic recommends writing tests first, tracking them in a structured file, telling the model "It is unacceptable to remove or edit tests", and using git for state and checkpoints with incremental progress. [7]

**Code-quality trend data.** According to GitClear (a vendor of code analytics; 211M changed lines, 2020–2024), copy/pasted lines rose from 8.3% to 12.3% of changes between 2021 and 2024, while moved (refactored) lines fell from 25% to under 10%. [22] The data is correlational and does not prove AI caused the change. [22]

## 4. Overengineering and how to counter it

Anthropic's prompting best-practices page says Claude Opus 4.5 and 4.6 "have a tendency to overengineer by creating extra files, adding unnecessary abstractions, or building in flexibility that wasn't requested". [7] Its suggested system-prompt block starts "Avoid over-engineering. Only make changes that are directly requested or clearly necessary" and covers scope (no refactoring or "improvements" beyond the request), documentation, defensive coding and abstractions ("The right amount of complexity is the minimum needed for the current task"). [7] The same page addresses related failure modes: hard-coding values to pass tests ("Tests are there to verify correctness, not to define the solution"), leftover scratch files, and over-spawning subagents where a direct grep would do. [7] The page also lists model-specific pages on task scope (Opus 5) and initiative and scope (Sonnet 5.5), which were not read. [7]

Independent measurements are thinner. SlopCodeBench (arXiv 2603.24755, March 2026; 15 agents, 36 problems) found agent code 2.3x more verbose and 2.0x more eroded than 473 open-source Python repositories, and erosion rising in 77% of trajectories. [8] Explicit quality guidance cut initial erosion and verbosity by up to a third but did not change how quickly quality degraded. [8] A November 2025 paper (arXiv 2511.13972) treats verbosity (excess documentation, layered control flow, defensive scaffolding) as a quality problem separate from correctness. [23] No study was found that counts unnecessary files or abstractions added by agents.

GitHub Spec Kit builds anti-overengineering into its project "constitution" with Simplicity and Anti-Abstraction articles, plan-template gates such as "Using ≤3 projects?", and a "Complexity Tracking" section where any failed gate must be justified. [24] These are LLM self-checks, and no evaluation was found. [24]

**What to copy.** Adopt Anthropic's minimal-scope block as a builder skill, add a reviewer check that flags new files, layers or abstractions not required by the task, and require a written justification for each added layer (the Spec Kit pattern). Because SlopCodeBench shows prompts alone do not stop decline, pair this with measurable checks such as diff size and new-file counts.

## 5. Architecture-aware multi-agent setups

- **Aider architect/editor (September 2024).** One model describes the solution and another turns it into edits. [25] On Aider's own benchmark, o1-preview went from 79.7% alone to 85.0% as architect with an o1-mini or DeepSeek editor, and Claude 3.5 Sonnet paired with itself went from 77.4% to 80.5%. [25] This "architect" plans the edit; it does not enforce architecture.
- **Spec-driven tools.** Kiro produces requirements.md, design.md (technical architecture, sequence diagrams, data flow) and tasks.md, and runs independent tasks in parallel waves. [26] Spec Kit's constitution and gates are described above. No evaluations were found for either.
- **MetaGPT** assigns roles in an "assembly line" and encodes standard operating procedures into prompts so agents can check intermediate results; only its abstract was read. [27]
- **Architecture conformance.** In the Slater pilot (arXiv 2512.04273, December 2025), under hexagonal-architecture constraints measured by AST parsing, GPT-5.1 had 0% violations and Llama 3 8B had 80%; the authors recommend automated architectural linting. [28] A study of 980 ADRs from 109 repositories (arXiv 2602.07609) found LLMs detect code that violates explicit, code-inferable decisions well and implicit or deployment-related ones poorly. [29]
- **ADRs written by LLMs.** Zero-shot GPT-4 generated relevant design decisions below human quality (arXiv 2403.01709), and giving about 3 to 5 prior ADRs improved generation (arXiv 2604.03826); both were seen only as search summaries. [30][31] No system was found that writes ADRs as part of a coding loop.
- **Fitness functions.** Practitioner write-ups describe ArchUnit, import-linter, pytest-archon and tsarch as guardrails inside the agent loop and advise error messages that tell the agent how to fix the violation. [32][33] This evidence is weak: vendor and blog content, with no published evaluation found.
- **Specification format.** A secondary blog reports that arXiv 2608.21747 (August 2026) found the specification format (for example OpenAPI or C4 models versus prose) changes weaker models' results substantially; the paper itself could not be read. [34]

## Implications for a multi-agent system

These are inferences from the findings above, ordered by strength of evidence.

1. **Deterministic architecture checks as Prolog-gated tools** (from SlopCodeBench, Slater, SWE-Refactor). Give the verifier per-project fitness functions: import or layer rules (import-linter, ArchUnit, dependency-cruiser), plus diff-size and new-file-count limits. Gate merges on them, and write error messages that include how to fix the violation.
2. **A refactoring skill with a verified protocol** (from 2411.04444, MANTRA, RefactorBench, Anthropic). Steps: freeze or add tests first; name each refactoring type; one atomic refactoring per step with a git checkpoint; verify with an AST or RefactoringMiner-style check that the named refactoring happened; prefer IDE/LSP refactoring engines over free-form edits when one exists; keep a state file of completed steps for multi-file work.
3. **A minimal-change builder skill** (Anthropic guidance, Spec Kit). Include Anthropic's anti-overengineering block, a rule against editing tests, and cleanup of scratch files. The reviewer flags new abstractions and requires a one-line justification for each, Spec Kit style.
4. **Repo-mode classification by the scout.** The evidence suggests different behaviour for structured repos (follow conventions; files and checks exist), messy repos (strangler-style, one verified atomic refactoring at a time) and small projects (minimal-change skill dominant). This three-way split is a design inference; no source evaluates it.
5. **Lean convention memory** (ETH study, Claude Code docs). Memory topics per project: `commands`, `conventions` (non-obvious, verifiable rules only), `architecture-rules` (each linked to a check when possible), `decisions` (short ADRs written by the architect, giving the last 3–5 as context), and `known-mistakes` (added when an agent repeats an error). Cap each file at roughly 200 lines, skip directory overviews, require reviewer approval for agent-proposed entries, and audit periodically for stale or conflicting notes.
6. **A conventions-keeper role is optional.** No evaluated system was found for a dedicated conventions-keeper or refactoring agent. The cheaper option is to give the existing architect and reviewer the skills above, and to judge a separate role only on measured results.

## Where sources disagree

- **Overviews in convention files.** Copilot recommends overview and layout sections and AGENTS.md suggests an overview section; the ETH study found overviews did not help navigation. [1][9][11] I lean to the study, which is empirical, while noting it covers issue-fixing tasks and a few agents only.
- **Auto-generated convention files.** Claude Code recommends `/init` as a starting point; the ETH study found LLM-generated files slightly reduced success. [2][10] These fit together if generated files are treated as drafts and trimmed to always-needed facts, which is what Claude Code's docs say belongs in CLAUDE.md. [10]
- **Prompt-level gates.** Spec Kit relies on constitution gates checked by the LLM; SlopCodeBench shows prompt guidance does not slow degradation. [8][24] I lean to SlopCodeBench, since Spec Kit has published no evaluation.
- **Refactoring safety.** The GPT-4o class-level study reports mostly safe, smell-reducing refactorings, while SWE-Refactor and RefactorBench report frequent failures. [3][4][21] The difference tracks scope: local refactors mostly succeed and compound or multi-file ones fail.

## Confidence and gaps

- Convention files have small or no effect on success and add cost: medium. One strong primary study; two corroborating preprints seen only as snippets. The exact percentages came via a summarising fetch.
- Multi-step refactoring is unreliable and tests alone are insufficient: high. Several independent benchmarks (RefactorBench, SWE-Refactor, 2411.04444, MANTRA) agree, though RefactorBench and MANTRA numbers come from search summaries.
- Overengineering: medium. Vendor admission (Anthropic) plus one benchmark (SlopCodeBench); no study counts unnecessary abstractions directly.
- Architecture fitness functions in agent loops: low. Practitioner anecdotes only.
- Not found: Cursor rules (MDC) format and size advice; Agent Skills progressive-disclosure details; Sourcegraph Cody context and code-graph RAG effects on agent results; evaluations of Kiro steering files, Claude Code subagents or plan mode, Cline/Roo architect mode, OpenHands or Devin; characterization-test generation for legacy refactoring; any evaluated conventions-keeper agent.
- Single-source claims: the ETH study numbers; SlopCodeBench numbers; RefactoringMirror 94.3%; GitClear trend data (vendor); arXiv 2608.21747 findings (secondary blog only); CodeWiki score (search summary only).

## Sources

1. https://arxiv.org/abs/2602.11988
2. https://arxiv.org/html/2602.11988v1
3. https://arxiv.org/html/2602.03712v1
4. https://arxiv.org/abs/2503.07832
5. https://arxiv.org/html/2503.14340v2
6. https://arxiv.org/html/2411.04444v1
7. https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices
8. https://arxiv.org/abs/2603.24755
9. https://agents.md
10. https://code.claude.com/docs/en/memory
11. https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions
12. https://docs.devin.ai/desktop/cascade/memories
13. https://aider.chat/docs/usage/conventions.html
14. https://arxiv.org/pdf/2607.27250
15. https://arxiv.org/html/2601.20404v2
16. https://aider.chat/docs/repomap.html
17. https://huggingface.co/blog/lynn-mikami/deepwiki
18. https://github.com/suhel-nz/deepwiki-open
19. https://pypi.org/project/repowiki/
20. https://arxiv.org/html/2510.24428v5
21. https://arxiv.org/html/2601.13139v1
22. https://www.gitclear.com/ai_assistant_code_quality_2025_research
23. https://arxiv.org/html/2511.13972v1
24. https://github.com/github/spec-kit/blob/main/spec-driven.md
25. https://aider.chat/2024/09/26/architect.html
26. https://kiro.dev/docs/specs/
27. https://arxiv.org/abs/2308.00352
28. https://arxiv.org/abs/2512.04273
29. https://arxiv.org/abs/2602.07609
30. https://arxiv.org/abs/2403.01709
31. https://arxiv.org/html/2604.03826
32. https://thenewstack.io/stop-ai-code-sprawl/
33. https://www.sonarsource.com/resources/library/ai-coding-agent-guardrails/
34. https://codex.danielvaughan.com/2026/08/25/architecture-as-capability-equalizer-specification-format-coding-agents-codex-cli-agents-md-model-selection/
