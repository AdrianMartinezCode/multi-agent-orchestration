---
name: decision-records
description: When a spec carries a design choice that deserves an architecture decision record, and how to draft a short one in the repo's own format. Load it when the design picks one of several real options, or adds a boundary, dependency or contract.
---
# Decision records

A decision record keeps the reason for a design choice after the spec is gone. The spec says what to build; the record says why this and not the alternative, in a form that lasts.

## 1. Does it need one?

| Write one | Skip |
|---|---|
| A new module, layer, boundary or dependency | A bug fix or a one-file change |
| A contract others rely on (API, schema, file format, message shape) | An implementation detail inside one module |
| Choosing one of several real options with a cost either way | A change that follows an existing record or convention |
| Reversing or superseding an earlier decision | Configuration or a version bump |

In a T2 repo a new module, layer or boundary needs a written decision anyway (`shared:architecture-fit`); propose it in the spec. When in doubt, skip: a record nobody needed is clutter.

## 2. Use the repo's format

Look first: `docs/decisions/` (the agents' own repo keeps a template and an index in `docs/decisions/README.md`), `docs/adr/`, `doc/architecture/decisions/`, or the format `CLAUDE.md` or `AGENTS.md` names. Copy the nearest existing record's headings, file naming (`NNNN-short-title.md`) and status words. If the repo has none, use this short form:

```markdown
# NNNN. Title

- Status: proposed
- Date: YYYY-MM-DD

## Context

The problem or force that makes the decision necessary, in a few lines.

## Decision

What we will do, in the active voice ("We will ...").

## Consequences

What gets easier, what gets harder, what to watch for.
```

Take the next number after the highest on the target branch, and check `origin/main` too: parallel work takes the same number. Add the record's line to the index if the repo keeps one.

## 3. Write it short

- One page. Context is the forces, not the history of the conversation. Decision is one choice, stated so it can be checked.
- Name the options you rejected, one line each with the reason; a decision with no alternative is not a decision.
- Give the real costs under Consequences, including the ones the choice makes worse. A record with only upsides is not honest.
- Link related records by number. A new record that replaces an old one says "supersedes NNNN" and the old one's status changes to "superseded by NNNN"; never rewrite an accepted record's decision.
- Status is **proposed** in the spec; the caller decides whether it becomes accepted.

## 4. Where it goes in the spec

The architect never edits the repo. Put the draft in the spec as a **Decision record** block under **Design** (or a file in **Changes** for the builder to create, with the draft inline), and say whether the index needs a line. If the caller's task says they write the records, leave the draft out and list only the decisions that need one.

Adapted from wshobson/agents plugins/documentation-generation/skills/architecture-decision-records (MIT).
