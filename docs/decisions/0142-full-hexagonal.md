# 0142. Full hexagonal architecture, layered features, a repository per entity

- Status: proposed (supersedes Decision 2 of 0128 once accepted)
- Date: 2026-12-12
- Plan: [docs/plan/hexagonal](../plan/hexagonal/README.md)

## Context

The feature modules (ADR 0128–0139) took features out of the core and put every tool call on one chain. The layout was kept *light* hexagonal: ADR 0128 Decision 2 allowed only `Store`, `ModelAdapter`, `AgentRunner`, `Gate` and `Clock` as ports. What is left, read from the code at `bbff6ee`:

- 60 loose files at the root of `src/`; a file's layer cannot be seen from where it lives.
- I/O inside the engine: 15+ files read definitions from disk, 6 spawn processes, 14 use `node:crypto`, 13 read `process.env`, 20 call `Date.now()` or `new Date()` even though `Clock` exists.
- `Store` is one port with about 40 methods and 9 sub-stores, two of them owned by features (`feedback`, `plans`), so a core port names features. Its interfaces live in the same files as the SQLite classes.
- Kernel leaks: `types.ts` imports `capabilities/types.ts`, `gate.ts` imports `features/types.ts`, the `AgentRunner` port file holds store logic.
- `agent.ts` holds both the `Agent` type and its file loader, and 66 files import it.
- Features import `hono` (six routes) and `better-sqlite3` (the migration slot).
- The page imports about 20 server and store files for their types.

## Decision

1. **Layers.** `core/domain` (pure), `core/app` (engine, use cases, read models in `core/app/queries`), `ports` (interfaces only), `adapters/<tech>` (sqlite, swipl, openai, fake, claude, http, mcp, cli, capabilities, definitions, git, system, memory), `main` (composition root, the only place an adapter is built), `contract` (wire types for the page), `sdk` (what agent packages import).
2. **All I/O behind ports.** Domain and app use no file system, processes, network, `node:crypto`, `process.env`, wall-clock reads or timers; `node:path` is allowed. New ports: `Ids`, `Env`, `Definitions`, `EventPublisher`, `Workspace`, `ProcessHost`, `CapabilityHost`, `ModelFactory`; `Clock` gains `sleep` and `every`.
3. **A repository per entity.** `Store` splits into `MessageQueue`, `SessionRepo`, `AuditLog`, `TurnRepo`, `StepRepo`, `TaskRepo`, `ApprovalRepo`, `QuestionRepo`, `ScheduleRepo`, `ExternalRepo`, `SubscriptionRepo` and query ports for read models. Callers take only what they use. `FeedbackRepo` and `PlanRepo` move into their features. One SQLite object may still implement them all; one database, one schema version (v17).
4. **Features are layered inside**: `features/<id>/{domain,app,ports,adapters}` with the same rules as core. `features/types.ts` keeps the core slots; `routes`, `migrations`, `cli` and the feature's store factory move to `features/adapter-types.ts`, read only by adapters and `main`.
5. **A layer test** (`test/layers.test.ts`) checks the import rules of every layer, the page's imports, and banned calls in domain and app. It starts as a ratchet over a baseline of today's violations and ends with an empty baseline, replacing `test/core-imports.test.ts`.
6. **No behaviour change.** The move runs in eleven phases (plan), one PR each, through `team:dev`'s `adaptive-change` workflow. File moves are done by `scripts/move-files.ts`, not by hand. Phases that change code shape record a golden file first.

## Consequences

- A file's place says its layer, and a test keeps it so.
- The engine runs in tests with no database, no disk and no clock (in-memory adapters), once phases 5–7 land.
- Many import lines change: about 580 in tests alone. Parallel work on `src/` conflicts during the move phases; land them quickly and one at a time.
- Agent packages import `defineAgent` from `src/sdk/` after phase 6.
- Deferred, each needing its own ADR: the outbox event log, supervision, reconcilers, a workflow engine, `web/src/features/`.
