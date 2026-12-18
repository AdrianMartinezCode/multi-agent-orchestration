# Research: an agent that sets up a project plugin for an unfamiliar repo

December 2026. This note condenses researcher task `t_12d6c7ba`; the full report and its sources are in that task's result. It is for the people who build the plugin onboarder ([ADR 0160](../../decisions/0160-plugin-onboarder-agent.md)) and for its skills, which apply each point below.

## What the evidence says

- **One agent is the default for coding.** Two 2025 studies found that single-agent systems matched or beat multi-agent ones on SWE-bench-style tasks, at far lower token cost (arXiv 2512.08296, 2511.00872). Anthropic reports that its multi-agent research system uses about 15× the tokens. No source gives a number. Our bound is one generalist, at most 3 agents and at most 1 team.
- **A second agent needs a named reason.** The accepted reasons are:
  - verbose output that the main context does not need;
  - fewer tools or tighter permissions;
  - a self-contained subtask that returns a summary;
  - work that is truly parallel;
  - an independent verifier.

  A sequential split that shares context (plan, then implement, then test) is not a reason.
- **Profile only what an agent cannot discover:**
  - the exact build, test, typecheck and lint commands, and how to run a single test;
  - CI checks, and commands that are slow or flaky;
  - dependencies that are not obvious, and areas of the code that mislead;
  - recorded decisions, and existing `AGENTS.md` or `CLAUDE.md` files.

  Generated overviews did not help agents and raised cost by about 20% (arXiv 2602.11988).
- **Only verified commands go into prompts.** The proposal marks any command that was not verified.
- **Keep prompts short,** well under 200 lines, and point to the repo's own instruction files instead of copying them. For each line, ask: could the agent find this by reading, and would it look? If both answers are yes, cut the line.
- **Hard limits go into enforced rules,** not prose. Each permission has a one-line reason tied to a profiling fact.
- **The shape of the proposal.** For each agent: its role, the evidence, its tools and permissions with reasons, a cost note, and what it may not do. The proposal also names the alternative it considered. The human answers approve, modify or deny for each item, and "modify" revises only that item. Nothing is written before approval.
- **Evaluate now only when the test command is fast and green.** Otherwise evaluate later, from the first real failures.

## Sizing signals, mapped to tiers

The onboarder reads the tier with the `architecture-fit` tiers and these signals, all of which a scout can check cheaply:

| Tier | Signals | Typical roster | Estimate after profiling |
| --- | --- | --- | --- |
| T0 small | one package, a few thousand lines, one test command | 1 agent | $4 |
| T1 growing | some folders by feature, partial tests, little written rule | 1–2 agents | $7 |
| T2 structured | modules with clear seams, CI, written rules or ADRs | 2–3 agents, maybe 1 team | $11 |
| T3 tangled | large, coupled, slow or flaky tests, few written rules | up to 3 agents, narrowed to the parts the human picks | $16 |

Each estimate covers writing, validating, landing and registering, plus evaluation (2 tasks per agent) when the human chose it. Profiling itself aims for $4.

## How the onboarder uses it

| Point | Where |
| --- | --- |
| Sizing bound, the five reasons, the tier table | skill `roster-sizing` |
| What to profile, verified commands | skill `repo-profiling` (the questions it gives each scout) |
| Short prompts, permissions with reasons | skill `plugin-writing`, which takes format facts from `plugin_format` |
| Scope, budget and proposal in one ask | skill `proposal` |
| Whether to evaluate, and which tasks | skill `evaluation-planning` |

## Gaps

These gaps are open:
- no source ranks repo signals by how well they predict useful agents;
- no documented rule says when to evaluate now and when later;
- nothing covers the approval of agent rosters.

The tier estimates are our guesses. Revise them after real runs.
