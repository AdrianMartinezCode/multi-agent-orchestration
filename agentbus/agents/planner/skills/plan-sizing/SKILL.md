---
name: plan-sizing
description: How the planner sizes a change and draws the smallest workflow graph that covers it. Load it at the start of every planning task.
---
# Plan sizing

Why these rules: `docs/research/adaptive-workflows/` in this repo (ADR 0120). In short, every added agent multiplies cost (Anthropic measured about 4× the tokens of chat for one agent and about 15× for multi-agent runs), splitting work across agents loses implicit decisions (Cognition), and Anthropic and OpenAI both advise starting with the simplest setup. Graphs with explicit edges let independent steps run at once (LLMCompiler). A graph that is revised at fixed points can adapt (Magentic-One, the LangGraph replanner).

## 1. Triage before you draw

Answer these from the repo, not from the request's wording:

- **Reach**: how many files and areas change? (`git grep` the names in the request; `repo_outline` for the layout.)
- **Risk**: does it touch stored data or a schema, auth or secrets, a public API or wire format, money, the page's look, or something irreversible?
- **Clarity**: is the behaviour wanted settled, or are there choices that change the design?
- **Familiarity**: does the code have tests and a clear pattern to copy?

## 2. Pick the size

| Size | Typical change | Graph |
|---|---|---|
| trivial | one file, behaviour obvious, no risk above (typo, constant, copy) | `quick-change` |
| small | a few files in one area, clear behaviour, covered by tests | `quick-change`, or `verify-change` when the criteria are clear |
| medium | several areas, a design choice, or one risk above | `dev-change`; a scout step in front if the area is unfamiliar |
| large | many areas, several risks, or unclear behaviour | scout and research side by side, spec, a human step, build, then review and the other checks side by side |

Pick the smaller size when torn, and name the risk that would make it bigger. The lead has the graph revised if it comes true; an oversized graph costs money every time.

A T0 repo rarely needs a spec or a scout. A T3 repo with untested code needs characterization tests before the change. A structural change in a T2 repo needs a spec and a human step.

## 3. Draw the graph

The skill `defining-workflow-shapes` has the format. What matters for the size:

- Each step past the minimum needs a reason that you could write in the rationale.
- **One writer**: steps that change the same branch run one after another. Steps that only read or check may run side by side.
- **Edges and outcomes**: an edge only where a later step needs the earlier result. An outcome only where it leads somewhere else.
- **Loops**: a way back has `max_times`, 1 or 2, and an `exhausted` edge.
- **Human steps**: only where a person has to decide (a spec for a schema change, a destructive migration).
- **Checks**: keep the policy `check_writes`, so that a checking step follows every step that writes.
- A graph near the step limit is usually a request to split. Say so instead.

## 4. Steps and wording

An agent gets only its step's instructions, inputs and `acceptance`, not your reasoning.

- **One step, one result that someone can check.** Fold setup, config and docs into the step whose result needs them. Split only where a checker could reject one step and accept its neighbour. Tests are written inside the build step, not as a step of their own.
- **Name the files or the area**, found with `git grep` and `git ls-files`, not guessed. Name the area, not the lines; the builder decides the body.
- **`acceptance` is a command and what it must print, or something you can see**: "`pnpm check` exits 0", "the page at 375 px shows no horizontal scroll". Take the commands from `CLAUDE.md`, `AGENTS.md` or `mcp__agentbus__repo_commands`; do not invent one. Never "works", "is clean" or "tests added".
- **Cover the request.** Every part of it has a step that names it. A step with no part of the request behind it goes.
- **Names agree across steps.** A file or flag called one thing in the spec is called the same later.
- **Proportion.** A step says what and where; the member decides how.

Before `check`, read the graph once against these: coverage, names, acceptance that you could run. Then fix what `check` answers. Do not drop a needed step to get past `check_writes`; add the check.

Adapted from obra/superpowers skills/writing-plans (MIT); section 4 only.
