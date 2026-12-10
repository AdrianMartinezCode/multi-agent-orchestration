# 0121. Workflow kinds

- Status: accepted
- Date: 2026-12-10

## Context

Every workflow so far ([0108](0108-workflows.md)) is read the same way: a router over files, followed by the lead in order. Two shapes need more than that: a **verification loop** (a maker, one or more verifiers, repeated until it passes or a limit is hit) and an **adaptive** workflow (a planner sizes the plan to the task from a library of steps). Each needs its own frontmatter keys, its own checks at load, its own words in the router, and its own drawing on the page. They are built in parallel, so the shared code has to give each a place of its own first.

## Decision

- **`kind:` in `WORKFLOW.md`**: `sequence` (the default, today's behaviour), `verification-loop` or `adaptive`. Any other value is an `AgentConfigError` on `kind`.
- **A kind is one file in `src/workflow-kinds/`** plus a line in its `index.ts`, a `WorkflowKindDef`:
  - `rootKeys`: extra keys `WORKFLOW.md` may carry; their values land in `Workflow.settings`.
  - `fileKeys`: extra keys the workflow's other files may carry; they land in each `WorkflowFile.extra`.
  - `check(wf)`: validates `settings` and `extra` after load, throwing an `AgentConfigError` naming file and field.
  - `routerNote(wf)`: lines the router adds after the files (how to run this kind). The router also says `Kind: <kind>.` under its title when the kind is not `sequence`.
  - `view(wf, { agentsDir, store, runs })`: extra data for the page, `kindView` in `GET /api/workflows/:name`.
- A key that the workflow's kind does not declare is still an unknown key. Sub-workflows carry their own `kind:`.
- `GET /api/workflows` rows and the detail carry `kind` (absent when the folder fails to load).
- **The page has one panel per kind** in `web/src/components/workflow-kinds/`, picked by `kindPanel(kind)`; it draws the detail's Steps section. An unknown kind is drawn as a sequence. A chip names the kind on the list row and the detail header when it is not `sequence`.
- `verification-loop` and `adaptive` start as empty kinds drawn as sequences; each gets its keys, checks, note, view and panel in its own change and ADR.

## Consequences

- A new kind touches no shared file beyond one line in each registry.
- Existing workflows load unchanged: no `kind:` means `sequence`.
- The view runs on every detail request, like the rest of the route; a kind that reads the store adds that cost there.
