# 0108. Workflows: folders of markdown, a generated router

- Status: accepted; Lookup and Gate superseded in part by [0110](0110-workflow-lookup-and-live-sub-paths.md)
- Date: 2026-12-09

## Context

The procedure the `dev` team follows (spec, approval, build, review, one fix round, retry rules, the report) was prose, written twice: in `teams/dev/team.md` and in the lead's `agent.md`. A hand-written list of steps drifts from the files it describes, and a procedure that lives in a prompt cannot grow without making every prompt longer.

The [workflow research](../research/workflows/README.md) recommends: frontmatter as the single source of truth, a generated router one level deep, bodies read lazily, validation at load, and no engine until a real run shows steps being skipped.

## Decision

- **A workflow is a folder holding `WORKFLOW.md`.** Any other `.md` below it, at any depth, is a file of that workflow. A subfolder with its own `WORKFLOW.md` is a sub-workflow (its files belong to it); one without is a group, named by its folder. Other files are ignored. No shape is required: sequence, DAG, router, protocols, checklists or a mix.
- **Frontmatter is the contract.** `WORKFLOW.md`: `name` (the folder name) and `description`. Other files: `name` (the file name), `description`, and optional `agent`, `gate: human`, `next: [names]`, `order`. Unknown keys, a name that is not its file, a multi-line description, a `next` naming nothing, a duplicate name in a level, an unknown agent and nesting deeper than 3 are `AgentConfigError`s naming file and field.
- **The router is built on every read**, never stored: `renderRouter` lists the files by group, ordered by `order` then name, and a sub-workflow as one line. Adding a file needs no other edit.
- **Lookup.** `workflows: [names]` in `agent.md` (every runner) and `team.md`. A name is the owner's `workflows/<name>/` if it exists, else the shared `workflows/<name>/`; never merged. A bad folder fails the agents that use it, at `Agent.load()`.
- **Prompt and readable sets.** The prompt lists the agent's own workflows and its team's if it leads the team; every member may read the team's.
- **Tool `read_workflow(workflow, file?)`**: the router, or one `.md` file of that level without frontmatter (cut at 64 KB). It reads the server's checkout, so it works for every runner in any task workspace, and runs at once.
- **Gate.** `own_workflow(Agent, Path)` for each readable workflow and sub-workflow path; `read_workflow` is allowed by `own_workflow/2`. An agent's restrict rules still apply.
- **Runs reuse tasks.** A step is a `create_task` whose input begins `Workflow: <name>, file: <path>`; `gate: human` is `update_task(input-required)` with a caller, `ask_human` without one.
- **First workflow:** `workflows/dev-change/`, attached by team `dev`; the step list leaves `team.md` and the lead's prompt.
- `pnpm cli workflows [--json]` lists every folder, its owner, who attaches it, errors and names that resolve nowhere.

## Consequences

- Adding a file to a workflow is one new file; adding a workflow to an agent or team is one name.
- A prompt grows by one line per workflow.
- `order`, `next` and `gate` are not enforced: the router tells the lead, the lead decides. An engine waits for a real run that shows skipped steps.
- Links in bodies are not validated, and skills are unchanged ([0078](0078-agent-skills.md)).
- A real `dev-change` run is pending.
