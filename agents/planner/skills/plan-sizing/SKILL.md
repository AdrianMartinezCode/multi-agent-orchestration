---
name: plan-sizing
description: How the planner sizes a task and composes the smallest plan that covers it from an adaptive workflow's step library. Load it at the start of every planning task.
---
# Plan sizing

Why these rules: `docs/research/adaptive-workflows/` in this repo (ADR 0120). In short, every added agent multiplies cost (Anthropic measured about 4× the tokens of chat for one agent and about 15× for multi-agent runs), splitting work across agents loses implicit decisions (Cognition), and Anthropic and OpenAI both advise starting with the simplest setup. Plans with explicit dependencies let independent steps run at once (LLMCompiler). Plans that adapt keep the plan in state and revise it at fixed decision points (Magentic-One, the LangGraph replanner).

## 1. Triage before you plan

Answer these from the repo, not from the request's wording:

- **Reach**: how many files and areas change? (`git grep` the names in the request; `repo_outline` for the layout.)
- **Risk**: does it touch stored data or a schema, auth or secrets, a public API or wire format, money, the page's look, or something irreversible?
- **Clarity**: is the behaviour wanted settled, or are there choices that change the design?
- **Familiarity**: does the code have tests and a clear pattern to copy?

## 2. Pick the size

The workflow's `sizes` list is smallest first. The usual reading, when its steps do not say otherwise:

| Size | Typical task | Plan shape |
|---|---|---|
| trivial | one file, behaviour obvious, no risk above (typo, constant, copy) | one writing step |
| small | a few files in one area, clear behaviour, covered by tests | writing step, then one checking step |
| medium | several areas, a design choice, or one risk above | spec (with the human gate), build, review; scout first if the area is unfamiliar |
| large | many areas, several risks, or unclear behaviour | scout and research in parallel, spec, build, then review and the other checks in parallel |

Pick the smaller size when torn, and name the risk that would make it bigger in `risks`. The lead re-plans if it comes true; an oversized plan costs money every time.

## 3. Compose the steps

- Take only templates whose **When** fits this task. Each step past the minimum needs a reason you could write in the rationale.
- One writer: steps that change the same branch run one after another. Steps that only read or check may run in parallel: give them the same `depends_on`.
- `depends_on` names every step whose result this step needs, nothing more. No cycles; the first steps have none.
- `gate: human` only where the template has one or a risk needs a person to decide (a spec for a schema change, a destructive migration).
- `acceptance`: one to three checks someone else can verify ("`pnpm check` passes", "no reviewer findings left", "the page shows X at 375 px"). Not "works well". More in 3b.
- Ids are short and say the step: `scout`, `spec`, `build`, `review`, `ui-check`. Two steps of one template need different ids (`build-api`, `build-page`).
- Stay well under `max_steps`; a plan near the limit is usually a task to split. Say so in the rationale instead.
- From the size in `review_from` on, every writing step needs a checking step after it; the tool refuses the plan otherwise.

## 3b. Step granularity and wording

The lead hands each step to an agent that has not seen your reasoning; the title and acceptance are what it and the lead get from you.

- **One step, one deliverable someone can check.** Fold setup, config and docs into the step whose deliverable needs them. Split only where a checker could reject one step and accept its neighbour (the API and the page it feeds, when the page can fail alone). Tests are written inside `build`, not as a step of their own.
- **Name the files or the area in the title**, found with `git grep` and `git ls-files`, not guessed: "build: add `retry` to `src/tasks/limits.ts`, tests in `test/limits.test.ts`", not "implement the feature". Name the area, not the lines; the builder decides the body.
- **Acceptance is a command and what it must print, or something you can see**: "`pnpm check` exits 0", "`git grep retryLimit` finds only `src/tasks/`", "the page at 375 px shows no horizontal scroll". Take the commands from `CLAUDE.md`, `AGENTS.md` or `mcp__agentbus__repo_commands`; do not invent one. Never "works", "is clean" or "tests added".
- **Cover the request.** Every part of the request has a step whose title or acceptance names it. A part with none is a gap; a step with no part of the request behind it goes (YAGNI).
- **Names agree across steps.** A file, function or flag called one thing in `spec` is called the same in `build` and `review`.
- **Proportion.** A plan whose titles repeat the request's details line by line has written the work, not planned it. The step says what and where; the member decides how.

Before `set_plan`, read the steps once against these: coverage, names, acceptance you could run, no step a checker could not tell done. Fix inline; this is a check you do, not a task for another agent.

## 4. Rationale and risks

The rationale is two to four lines: what sets the size (files, areas, risks you read) and why each step beyond the minimum is there. Risks are short phrases the lead can watch for ("touches the tasks schema", "the page layout at phone width").

## 5. When the tool refuses

`set_plan` returns every problem at once: fix all of them and call it once more. Do not drop a needed step to get past the review rule; add the check.

## Re-planning (for the lead)

A new version (`set_plan` with `reason`) when a step fails twice, a check rejects the work twice, or a result shows later steps are wrong or missing. Done and running steps stay as they are. A revision that adds no agent, no gate and no size keeps its approval; anything more goes back to the caller.

Adapted from obra/superpowers skills/writing-plans (MIT); section 3b only.
