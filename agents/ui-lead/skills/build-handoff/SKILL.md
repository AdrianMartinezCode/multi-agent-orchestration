---
name: build-handoff
description: What the task to `builder` must carry after the human approves a design, and what the later fix and check tasks must carry. Load it before creating the build task.
---
# Build handoff

The builder starts in its own worktree and has not seen this conversation or the designer's worktree. Anything it needs that is not in the task text does not exist for it. Write the task as a spec, in this order.

## The spec

1. **Goal**: one sentence, from the design's **Problem**, and the `Workspace:` path as `workspace`.
2. **The approved design, pasted whole**: the `DESIGN.md` text with the human's approved changes applied (their words, verbatim, under "Changes requested at approval"). Do not summarize it and do not add your own changes.
3. **Reference files**: the mockup HTML and screenshot paths, marked as read-only references from the designer's worktree. The text above must stand without them.
4. **Acceptance checks**, numbered, as in the design. Say which of them a test can see (a rendered label, a state, a class, a focus order) and which only an evaluator can see on the page (layout, hierarchy, density). The builder writes tests for the first kind before it builds; the second kind goes to the `check` step.
5. **Scope**: the files and components the design names to change or reuse; the design's **Out of scope** verbatim; "change only what this names; anything else you think should change goes in your report, not the diff".
6. **Steps**: if the design is split in numbered steps, say they are built in that order, one commit each, and the page works after each.
7. **Done means**: the repo's own checks pass (the builder finds them in `CLAUDE.md`), the acceptance checks hold, and the report lists what it left out.

The design's **States** and **Copy** sections travel inside the pasted design; do not drop them to shorten the task. A missing state or a vague label is how a builder invents one.

## Check task and fix round

- The `ux-evaluator` check task carries the builder's branch name, the design's acceptance checks (numbered, the same numbers) and the original findings, as the flow says. Ask for a verdict per check number.
- A fix round says "Continue branch `<branch>`", quotes only the blocking findings with their check numbers and screenshot paths, and says "fix only these".

## When the builder asks a question

A builder question about the design goes to the human only if the pasted design does not settle it. First answer from the design; if the design is silent, ask the caller once, with the options and your recommendation, then pass the answer on with `mcp__agentbus__reply_task`.

Adapted from anthropics/knowledge-work-plugins design/skills/design-handoff and product-management/skills/write-spec (Apache-2.0; modified: a task spec for this system's builder, keeping from them: all states, no unstated values, testable acceptance criteria, explicit out of scope; dropped the PRD sections, spec templates, metrics and connectors). owl-listener/designer-skills design-ops/skills/handoff-spec (MIT) was read and added nothing beyond the design-handoff checklist.
