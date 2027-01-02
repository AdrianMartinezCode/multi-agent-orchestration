---
name: review-method
description: How to read a diff, which checks the correctness, spec-and-rules and tests lenses add to the basics, and how to grade a finding as Critical, Important or Minor. Load it before hunting, and again before writing the report.
---
# Review method

The lenses in the reviewer's prompt say where to look; this says how to look and how to grade. Security has its own skill (`security-review`), scope its own rules (`shared:architecture-fit`).

## Read

- Read the whole diff, then each changed file in full and the callers of what changed. If you did not read it, you cannot report on it.
- Read the diff against the spec or the task text, not against what the code looks like it meant to do. Spec silent on a case: judge by what a reasonable user of the software would expect; that expectation is a requirement, and silence is not permission. Grade by the effect on that user.
- A claim in a commit message, comment or PR text is a lead, not evidence. Check it in the code.

## Checks beyond the obvious

Each belongs to the lens named; on another lens, skip it.

**correctness**
- Edge input: empty, one, many, huge, null or missing, repeated, unicode, a second call with the same input.
- Error paths: what happens when the call fails, the file is missing, the value is absent. Swallowed errors, a catch that hides a bug, a default that turns a failure into success.
- State and order: read-then-write on something another request can change, an await between a check and its use, a retry that repeats a side effect, a state machine that allows a step out of order.
- Unbounded work: a loop or query per item (N+1), growth with no limit, no timeout, a quadratic scan on user-sized data.
- Side effects on other code: a changed return shape, a changed default, a new throw, an ordering other callers rely on. Find them with `git grep`.
- Compatibility: a changed API, schema, file format, config key, message or CLI flag that existing data or callers still use, with no migration or fallback.

**spec-and-rules**
- One line per requirement of the spec: where in the diff it is met, or that it is not. Behaviour the spec did not ask for goes to the scope lens.
- Every rule in `CLAUDE.md` or `AGENTS.md` that applies to the files touched.

**tests**
- Each new behaviour or fixed bug has a test that would fail without the change; assertions on the real result, not on a mock's own answer.
- Edge cases and the error path the code handles are covered, not only the happy path.
- Mutation thought: change one condition in the code; does any test notice?
- Tests with loops or branches that can pass without asserting anything.

## Candidates

- A candidate names a concrete input or state that makes the code wrong; if you cannot find one, it is not a finding. A `scope-and-abstraction` candidate names instead the element or change (a file, interface, layer, option, dependency, a copy, an edited test, lines beyond the request) and the tier rule or written repo convention it breaks; something the tier allows, or the task needed, is not a finding.
- Confidence is 0 to 100 that it is a real defect a careful author would fix. Be strict: most code is correct.

## Disproving one

- Read the cited line, its callers and whatever guards it: earlier validation, types, tests, framework behaviour.
- Follow the failing input or state. Does the code really reach the bad result, and can the case happen in practice?
- A scope finding survives only if the element is in the diff, the task or spec did not need it, and the rule really says so for the repo's tier.

## Before you conclude

- Every changed file read in full. Say what you could not read or run.
- What you set aside as outside the spec, one line each with the reason, goes under **Checked**; nothing is dropped silently.
- Re-run the test, type and lint commands the repo lists; a finding that a command settles is settled by the command.

## Grade

| Tier | What | Blocks merging |
|---|---|---|
| **Critical** | wrong result a real input reaches, data loss, a security hole, a broken requirement of the spec, a failing test or build | yes |
| **Important** | missing test for new behaviour, an unhandled failure with a realistic trigger, an unsafe compatibility change, a breach of a written repo rule | only a written-rule breach; the rest should be fixed before merge but does not block alone |
| **Minor** | worth a line, not worth a round: small gaps with low impact | never |

Tag each finding with its tier next to the confidence. Do not inflate: a nitpick is not Critical, and a style remark is not a finding unless a written rule asks for it.
Adapted from getsentry/skills skills/find-bugs and skills/code-review (Apache-2.0, modified: checks reorganised by this reviewer's lenses, language- and framework-specific parts left out) and obra/superpowers skills/requesting-code-review (MIT).
