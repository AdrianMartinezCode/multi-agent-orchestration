# 0134. Approvals as a feature module

- Status: accepted
- Date: 2026-12-11

## Context

Phase 5 of the feature modules plan (ADR 0128) moves deciding approvals (ADR 0037, 0093) into `src/features/approvals/`. Before the move, the two external tools `list_approvals` and `decide_approval` were in `src/agentbus/external-approvals.ts`, called from a branch in `callTaskTool` and listed from the `APPROVAL_TOOLS` constant. `/api/approvals` was in `src/server/approvals-route.ts`, mounted directly by `app.ts`. `pnpm cli approvals`, `approve` and `reject` were in `src/cli/commands.ts` and `src/cli/main.ts`.

`test/features/approvals-golden.json` was recorded from that code first. It covers ask, approved-once and denied on the native, agentbus and hook paths, a tainted thread, both external tools with `tools/list` over HTTP and stdio, the CLI with the exact usage text, `GET` and `POST /api/approvals` (including 401 without the token), and dismissal. It is unchanged by the move. The new `pnpm golden:record` script (`GOLDEN_RECORD=1 vitest run test/features`) records the feature goldens; the builder agent may run it.

## Decision

`approvals` is one `defineFeature({ id: "approvals", routes, cli, external })`, registered last, after `questions`.

- **External tools.** `external.ts` holds `mayApprove`, `approvalsOf`, `callApprovalTool` and the two tools, with the same descriptions, schemas, checks and error texts. Each tool's `call` runs the grant check first, as before.
- **New contract field.** `ExternalTool.offered?(deps, caller)` says which callers see a tool. In `src/agentbus/external.ts`, `externalTools()` lists only feature tools without `offered`. `grantedTools(deps, caller)` lists the ones whose `offered` is true, after the notice tools, so `tools/list` keeps its order and still hides the approval tools from ungranted callers. The stdio bridge lists them all through `grantedToolDefs()`, as it listed `APPROVAL_TOOLS` before. All of these are functions, so nothing reads the registry at module load (ADR 0130).
- **Routes.** `route.ts` is the old `approvals-route.ts`, mounted by the registry loop in `app.ts`, which passes `store` and `events`. The auth middleware (`app.use("*", localAccess(...))`) is registered before any route, so it covers the routes in the new position too.
- **CLI.** `cli.ts` has the `approvals`, `approve` and `reject` commands with the same output, the same `UsageError` and the same usage lines. `featureUsage()` appends them last, where the lines were before, so the usage text is byte-identical. The global `--reason` option stays in `main.ts`; the commands read it from `ctx.flags`.

## Kept in core

- `src/approvals.ts`: `settle` and `APPROVED_RULE` (the PEP), `summarize` (used by core notices), and `decideApproval` with `staleApproval`. `decideApproval` writes the one-shot grant that `settle` uses, so both halves stay in one file; the feature's CLI, route and tools call it.
- The approvals and externals stores, the schema, dismissal (`dismiss.ts`, `cancel.ts`, `tasks.ts`), the `granted/0` fact and the action key in `prolog/`.
- `pnpm cli external grant|revoke` and `--can-approve`: subcommands of core `external`. No slot for subcommands of core commands was added.
- The server instructions and approval notices (`external-notices.ts`, `notices.ts`), and the page's pending counts (`app.ts`, `agent-route.ts`).
- Plan approval of adaptive runs (`src/adaptive/*`), a different concept.

## Consequences

`git grep -n APPROVAL_TOOLS src` is empty. Outside `src/features/approvals/`, `git grep -il -e approval -e grant src` lists the files above, the chain, gate and turn plumbing that carries `approvals` deps, other features' text, the registry's import, and `agentbus/external.ts` for the `grantedTools` and `grantedToolDefs` names. `test/external-approvals.test.ts` and `test/stdio-bridge.test.ts` import the tool definitions from the feature; `test/features/registry.test.ts` lists the fourth feature. The chain, memory, feedback and questions golden JSON files are unchanged.
