# 0128. Feature modules, light hexagonal, one interceptor chain for tool calls

- Status: accepted (stage order in Decision 3 superseded by 0129)
- Date: 2026-12-10
- Plan: [docs/plan/feature-modules](../plan/feature-modules/README.md)

## Context

`src/` has about 24k lines in 59 flat root files and no import cycles. Adding a feature still means editing many shared hub files: the feedback commit (`5495864`, ADR 0126) touched 14 of them. `src/act.ts` is an `if (action.kind === …)` chain that imports every feature. The same tool-call steps (resolve, guards, gate, approvals, audit) are repeated in `act.ts`, `code-tool.ts`, `capabilities/run-tool.ts`, `server/gate-route.ts` (also used by `claude/sdk-runner.ts`) and `task-service.ts` (used by `agentbus/external.ts` and the HTTP API). `src/capabilities/` (ADR 0100) already shows the shape we want: one file per capability plus a line in a registry.

## Decision

1. **Feature modules with a registry.** A feature is one `defineFeature({ id, tools, interceptors?, frontmatter?, facts?, migrations?, routes?, cli?, external?, dependsOn? })` in `src/features/<id>/`, listed in `src/features/registry.ts`. Core code (dispatcher, runners, turn loop, commit, gate engine, queue, event bus) loops over the registry and never imports a feature. When the registry loads, it rejects duplicate tool names, frontmatter keys, migration versions or fact names, and any missing `dependsOn`.
2. **Light hexagonal.** The ports are the existing `Store`, `ModelAdapter`, `AgentRunner` and `Gate`, plus an injected `Clock`. No other ports.
3. **One interceptor chain for every tool call** (`src/chain/`). The stages run in a fixed order: resolve address → delegation guards → gate → approvals → taint/limits → budget → execute → audit → metrics. Within a stage, core steps run before feature steps, and a step that does not call `next()` stops the chain. The audit row is written once the decision is known, as today. Because `execute` awaits `next()` before it applies the effect, feature steps in the execute, audit and metrics stages run before the effect and before `state.outcome` is set; phase 1b must resolve that (for example with a separate post-effect stage) before any metrics step is added. The native runner, agentbus (internal and external), the Claude hook route and the SDK runner all use it. Features add tools and, where they need to, interceptors; they do not add branches.
4. **Roles.** The gate (Prolog, `gate.ts`) is the **policy decision point (PDP)**. The chain, the `PreToolUse` hook route and the SDK `canUseTool`/PreToolUse callback are **policy enforcement points (PEP)**. Facts (`prolog/facts.ts` plus each feature's `facts`) are the **policy information point (PIP)**. `test/chain/pep-coverage.test.ts` checks that no side effect can skip a PEP: at runtime, every tool on every path with a denying gate produces no effect; statically, effect writes happen only in chain execute handlers.
5. **Facts** are built per feature and assembled in one place. Each feature declares the predicate names it asserts. Existing names are kept, so the rules do not change.
6. **Migrations** keep one global `user_version` (v17). A feature's migrations carry global numbers; the registry sorts them and checks them.
7. **`tasks`** is a feature that others may depend on (`dependsOn`). The task store and the `task:<id>` thread helpers stay core.
8. **`web/src`** may later take the same split (`web/src/features/<id>/`) when a feature's view changes. It is not planned here.

No behaviour changes. The refactor lands in phases, one PR each. Phase 1 is split in two:

- **1a**: the registry (empty) and the chain. Only `act.ts` `runTool` moves onto it, so the native runner (`turn.ts`) and agentbus internal (`agentbus/server.ts`) use it. Hub files may read the empty registry, as a no-op. Golden tests are recorded from today's `runTool` before any code moves. `pep-coverage` covers the native and agentbus paths at runtime.
- **1b**: `code-tool.ts`, `capabilities/run-tool.ts`, `task-service.ts` (with a `throwOnDeny` adapter) and the hook and SDK path (`decideToolUse`) move onto the chain; `pep-coverage` extends to every path and adds the static scan.

Then `feedback`, then memory, questions, approvals, workflows, plans and tasks, then the old `act.ts` branches are removed and a core-import guard is added. The golden tests prove that each phase is equivalent.

## Consequences

- A new feature is a folder plus a line in the registry. Core hub files stop growing.
- Every tool call has one enforcement path. A new path has to use the chain or the PEP test fails.
- Phases 1–9 are several PRs of pure moves. For a while the old dispatch (`legacy-execute.ts`) and the registry live side by side, and until 1b lands some paths still repeat the steps outside the chain.
- Fact names and migration numbers stay global, so features still coordinate through the registry's load-time checks.
- Research: `docs/research/software-architecture/README.md`.
