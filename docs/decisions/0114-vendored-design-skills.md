# 0114. Vendor published design skills into the UI agents and builder

- Status: accepted
- Date: 2026-12-09

## Context

The `ui` team's first redesign round ([0111](0111-one-status-source-single-placement.md)–[0113](0113-failure-card-task-tree-timeline-meters.md)) changed the page, but the human found the result shallow: the threads view still scrolls without structure, workflows are missing from the page, metrics say little. The designer's skills ([0101](0101-ui-quality-team.md)) are short rewrites of published skills, and the builder had none, so it built UI from the spec alone. The published skills carry much more: impeccable's references on Operate surfaces, layout, typesetting and a craft floor; Anthropic's `frontend-design` on choosing a direction; Vercel's web interface guidelines as a full rule list.

## Decision

- **Vendor the skills as published**, each folder with its license and a `SOURCE.md` (repo, path, commit): `impeccable` (pbakaus/impeccable, Apache-2.0; `SKILL.md` and `reference/` only, its downloaded-binary launcher left out, with a local note pointing at its "launcher unavailable" path), `frontend-design` (anthropics/skills, Apache-2.0) and `web-design-guidelines` (vercel-labs/agent-skills, MIT; rules pinned in `references/command.md`).
- **Who gets what**: `ui-designer` gets all three, loading `impeccable` and `frontend-design` for a redesign; `ux-evaluator` gets `web-design-guidelines` for a code pass on `check`; `builder` gets `frontend-design` and `web-design-guidelines` for UI changes. Each is a copy in the agent's own `skills/`, since shared skills are deferred ([0085](0085-agent-events-shared-code.md)).
- **The rewritten skills stay**: they hold this page's specifics (its tokens, the chat patterns), which the published skills do not know.
- `nextlevelbuilder/ui-ux-pro-max` was weighed and left out: its value is a Python search over 3 MB of data, and the agents may not run Python.

## Consequences

- The agents' prompts stay short; the long references cost context only when loaded.
- About 700 KB of vendored markdown in the repo; updating means copying a folder again from upstream at a new commit.
- Whether the deeper skills produce a deeper redesign is checked by the next `ui` round on the threads view, workflows and metrics.
