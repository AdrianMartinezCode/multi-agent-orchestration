# 0143. Agent skills adapted from skills.sh

- Status: accepted
- Date: 2026-12-14

## Context

Most agents had few or no skills ([0078](0078-agent-skills.md), [0127](0127-shared-skills-architecture-fit.md)): lead, debugger, ops, feedback, data-generator, ml-engineer and ui-lead had none. [skills.sh](https://www.skills.sh/) is a public directory of Agent Skills (SKILL.md folders from GitHub repos), so it could show what we lack and what others already wrote.

The round ran through agentbus from an outside session. The `researcher` took one task per group: dev, ml, ui, and the agents in no team (tasks `t_5bd62ea2`, `t_9ad5642e`, `t_1404e850`, `t_664b90f9`, $6.36 together). Each report lists 2–5 candidates per agent with source repo, install count and security audits, the gaps, and skills to avoid. `builder` then took ten tasks, one per pair of related agents (researcher on its own), and adapted the picks ($8.47 together). Builder has no network, so the source repos were cloned read-only into `data/skills-src/` (git-ignored) for it to read.

Findings that shaped the decision:

- `obra/superpowers` matches the dev roles almost one to one (TDD, systematic debugging, verification before completion, subagent-driven development, receiving code review).
- Nothing on skills.sh covers this system's own processes: a file:line code map, sizing a change, stuck-task triage, shipping to the running server, triaging feedback into memory, leakage, label errors, drift, data cards, slice intervals. Those stay in-house.
- Install counts don't tell you about quality. Some popular skills fail a security audit, and many are tied to a vendor (Vercel, Supabase, Databricks, Firecrawl) or assume a human answers questions.

## Decision

**Adapt, never install.** Upstream skills are not added as they are. Each one is read in full and rewritten for a headless Agent SDK agent in this system: no interactive steps, no issue tracker, messaging only through agentbus, the gate's tools, builder as the only writer. Vendor- and platform-specific parts are dropped, and an upstream skill that adds nothing is skipped with a reason. Material comes only from MIT, Apache-2.0 or ISC sources. Each adapted file ends with `Adapted from <owner>/<repo> <path> (<license>)`, saying it was modified where Apache-2.0 asks for that. A source without a licence is used for its idea only, in our own words.

**What each agent got** (new skill in bold, otherwise an existing skill extended):

| Agent | Skills | From |
|---|---|---|
| scout | **code-map** | in-house |
| architect | **spec-writing**, **decision-records** | mattpocock/skills to-spec; wshobson/agents architecture-decision-records |
| lead | **delegating-tasks** | superpowers subagent-driven-development, dispatching-parallel-agents, code review pair |
| planner | plan-sizing (step granularity, self-check) | superpowers writing-plans |
| builder | **vitest**, **review-fixes**, shared:test-driven-development, shared:verification-before-completion | antfu/skills vitest; superpowers |
| debugger | **root-cause**, the two shared skills | superpowers systematic-debugging; mattpocock diagnosing-bugs |
| reviewer | **security-review**, **review-method** | getsentry/skills security-review, find-bugs, code-review; superpowers requesting-code-review |
| verifier | verdict (evidence, not claims), shared:verification-before-completion | superpowers |
| ux-evaluator | **accessibility-audit** (WCAG 2.2 AA with its browser tools) | addyosmani/web-quality-skills accessibility |
| ui-designer | **design-tokens**, **ux-writing**; duplicate `frontend-design` removed; impeccable's interactive init noted | julianoczkowski / owl-listener designer-skills |
| ui-lead | **feedback-synthesis**, **design-review**, **build-handoff** | anthropics/knowledge-work-plugins (design, product-management) |
| ml-planner | ml-stages (experiment record written before the task) | K-Dense-AI scientific-agent-skills |
| data-generator | **pdf-extraction**, **build-provenance** (`manifest.json`) | anthropics/skills pdf; in-house |
| data-curator | data-checks (manifest, duplicates, class balance, KS drift, power) | K-Dense statistical-analysis ideas |
| ml-engineer | **scikit-learn** | K-Dense scikit-learn |
| model-evaluator | eval-protocol (cluster and paired bootstrap, effect size, slice caution) | K-Dense and Anthropic statistical-analysis |
| ops | **stuck-task-triage**, **shipping-a-branch** | in-house; superpowers finishing-a-development-branch |
| feedback | **judging-feedback**, **writing-memory-notes** | superpowers receiving-code-review; github/awesome-copilot remember |
| researcher | research-method, report-format, source-quality: prompt-injection rules, a support status per claim, `[CITATION NEEDED]`, Contrarian views and Rerun inputs sections | affaan-m/ecc; 199-biotechnologies (idea only); galaxy-dawn/claude-scholar; firecrawl/firecrawl-workflows |

**Two new shared skills**, `test-driven-development` and `verification-before-completion`, because builder, debugger and verifier need the same rules ([0127](0127-shared-skills-architecture-fit.md)).

**Skipped on purpose:** design skills that overlap frontend-design and web-design-guidelines; `improve-codebase-architecture` (overlaps 0127 and fails its Snyk audit); superpowers `brainstorming` (asks a human); Biome and SQLite skills (under 3.5K installs); `typescript-advanced-types`; vendor-tied research and data skills; systematic-debugging for ops (ops hands bugs to debugger).

## Consequences

- Every agent now has at least one skill. The skill bodies load only when an agent uses them, so prompts grow only by each skill's name and description.
- Not yet checked in a real run: whether each agent loads its new skills at the right moment. The thresholds builder picked for data-checks (KS 0.2, more than 5% duplicates, at least 30 items per class in dev, Jaccard 0.9) are starting values and come from no source. The PDF snippets have not been run against real PDFs.
- The K-Dense `scikit-learn` skill says BSD-3-Clause in its frontmatter while its repo is MIT. Its attribution line records both. If that matters, rewrite the skill.
- `data/skills-src/` is a local cache, not part of the repo. To redo the round, clone the repos named above again.
- The gate denies `<` and `>` in builder's commit messages, so the agents' commits carry no `Co-Authored-By` trailer.
