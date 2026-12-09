# Agents for UI quality

Research for the `ui` team ([ADR 0101](../../decisions/0101-ui-quality-team.md)), 2026-12-09.

## The need

UI work often falls behind the features. A feature ships without anything on the page (agent souls), a structure is not visible (teams on the Agents tab), or a whole view feels dated (the chat). The team should handle four kinds of task:

1. **Audit**: given product docs and a page, find the pain points a user would hit and judge usability.
2. **Coverage**: given a feature's spec, check whether the page surfaces it properly.
3. **Feedback**: "I don't see the team distribution on the Agents tab": reproduce it, propose a fix, get it built, check it.
4. **Redesign**: "the chat feels old": iterate a view with a design the human approves.

## Existing skills and agents

Checked on 2026-12-09. "Fetched" means the SKILL.md or agent file was read; the others were seen in listings only.

| Candidate | Licence | Method | Fit | Use here |
| --- | --- | --- | --- | --- |
| [OneRedOak/claude-code-workflows `design-review`](https://github.com/OneRedOak/claude-code-workflows) (fetched) | MIT | Playwright-driven subagent, 8 phases: interaction, responsive (1440/768/375), visual polish, WCAG AA, robustness (empty/error/loading, overflow), code health, content and console. Blocker / High / Medium / Nit. Describes problems, not fixes. | coverage, redesign check | Phases and triage in `spec-coverage` and `heuristic-evaluation` |
| [jezweb/claude-skills `ux-audit`](https://github.com/jezweb/claude-skills) (fetched) | MIT | Walk the live app as a persona before any verdict; first-time-user lens; hard gates (console errors, 5xx); repro, evidence, suspected code location; Pass / Conditional / Fail; re-check after fixes. | audit, feedback | "Interact before judging", hard gates, repro fields |
| [mastepanoski/claude-skills](https://github.com/mastepanoski/claude-skills) `cognitive-walkthrough`, `nielsen-heuristics-audit` (fetched) | MIT | The four walkthrough questions per action with a persona; Nielsen's ten heuristics; page text treated as data. | audit | `cognitive-walkthrough`, `heuristic-evaluation` |
| [vercel-labs/web-interface-guidelines](https://github.com/vercel-labs/web-interface-guidelines) (fetched) | MIT | 100+ rules (interactions, animation, layout, content, forms, performance), checked against code. | redesign build gate | Condensed in `interface-guidelines` |
| [pbakaus/impeccable](https://github.com/pbakaus/impeccable) (fetched README) | Apache-2.0 | `critique`, `audit`, `polish`, `distill` commands; PRODUCT.md / DESIGN.md context files; anti-"AI slop" rules. | redesign | Critique → direction → polish loop in `ui-redesign` |
| [Playwright test agents](https://playwright.dev/docs/test-agents) (fetched) | Apache-2.0 | Planner explores the app from a PRD and writes a plan of reachable flows. | coverage | Requirement → path → screenshot table |
| [anthropics/skills `webapp-testing`, `frontend-design`](https://github.com/anthropics/skills) (fetched) | Apache-2.0 (frontend-design) | Look first (wait for network idle, screenshot), then act; design quality guidance. | all | Look-then-act in `page-capture` |
| Anthropic `design` plugin (installed, [ADR 0059](../../decisions/0059-design-plugin-skills-only.md)) | | design-critique, accessibility-review, ux-copy for Claude Code sessions | | Kept for humans' sessions; not duplicated |
| [ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | MIT | Large CSV style search for landing pages | weak | Skipped |
| [assistant-ui](https://github.com/assistant-ui/assistant-ui), [vercel/ai-elements](https://github.com/vercel/ai-elements) | MIT | Chat UI primitives (conversation, message, reasoning, tool call) | redesign of the chat | Patterns in `chat-ui-patterns`, no new dependency |

The skills in `agents/ux-evaluator/skills/` and `agents/ui-designer/skills/` are written for this repo in our own words, following the methods above and crediting them; no file is copied.

## What the papers say

- **One LLM pass finds a lot but misses cross-screen problems.** On mobile screenshots GPT-4 found 73–77% of the pooled issue set (one expert: about 17%), re-found 94–96% on repeat runs, but caught only 43–50% of issues spanning several screens and produced many severity-0 items. → a cross-screen pass, a severity scale, drop severity 0. [arXiv 2507.02306](https://arxiv.org/html/2507.02306v1)
- **Results vary with the setup**; GPT-4o on web screenshots found 21% of experts' issues plus false positives. → findings must point at a screenshot and element, and be checked. [arXiv 2506.16345](https://arxiv.org/abs/2506.16345)
- **AI plus a verify step gives the best coverage**: AIs found new defects but more duplicates and false positives. → several lenses, then merge and validate (as `reviewer` does). [arXiv 2510.17056](https://arxiv.org/abs/2510.17056)
- **Screenshot and structure each miss things.** Layout data missed overlaps; accuracy fell over repeated revision rounds. → give both the screenshot and the accessibility tree; limit fix rounds. [arXiv 2403.13139](https://arxiv.org/html/2403.13139v1)
- **Examples and marked regions help**: few-shot expert critiques improved LLM feedback by 55%. → keep graded examples of our own page in the skills over time. [UICrit, arXiv 2407.08850](https://arxiv.org/abs/2407.08850)
- **Simulated users are a dry run, not evidence.** [UXAgent, arXiv 2504.09407](https://arxiv.org/abs/2504.09407)

## Consequences for the design

- The agents need eyes: a browser that opens a local page, walks steps, and gives screenshots plus the accessibility snapshot (the `browser` capability, [ADR 0100](../../decisions/0100-capabilities.md)).
- Evaluation is several lenses in parallel, then a merge and validate step against the screenshots, with severity 0–4.
- Design is a separate role from evaluation and from building: the designer writes a design and a static mockup, the human approves, `builder` (dev team) builds it, and the evaluator checks the result once more. At most one fix round.
