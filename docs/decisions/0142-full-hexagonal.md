# 0142. Full hexagonal architecture, layered features, a repository per entity

- Status: accepted (supersedes Decision 2 of 0128)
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
2. **All I/O behind ports.** Domain and app use no file system, processes, network, `node:crypto`, `process.env`, wall-clock reads or timers; `node:path` and `node:util` (pure string work and comparison) are allowed. New ports: `Ids`, `Definitions`, `EventPublisher`, `Workspace`, `CapabilityHost`, `ModelFactory`; `Clock` gains `sleep` and `every`. The environment is not a port: `main` reads it and passes values in. A process port was not made either: no core code starts or stops a process (`main` does).
3. **A repository per entity.** `Store` splits into `MessageQueue`, `SessionRepo`, `AuditLog`, `TurnRepo`, `StepRepo`, `TaskRepo`, `ApprovalRepo`, `QuestionRepo`, `ScheduleRepo`, `ExternalRepo`, `SubscriptionRepo` and query ports for read models. Callers take only what they use. The feedback and plan repositories move into their features, which merge them into an open `FeatureRepositories` interface, so no core port names a feature. One SQLite object may still implement them all; one database, one schema version (v17).
4. **Features are layered inside**: `features/<id>/{domain,app,ports,adapters}` with the same rules as core; a feature's `app` may also use the `app` of a feature it names in `dependsOn`. `features/types.ts` keeps the core slots; `routes`, `migrations`, `cli` and the feature's store factory move to `features/adapter-types.ts`, read only by adapters and `main`.
5. **A layer test** (`test/layers.test.ts`) checks the import rules of every layer, the page's imports, and banned calls in domain and app. It started as a ratchet over a baseline of the violations at the start, and now fails on any violation; it replaces `test/core-imports.test.ts` (outside `src/features/`, only `main` and `contract` reach a feature's own files).
6. **Adapters may use each other**, never `main`. The hexagon's boundary is between core and adapters; the HTTP app reading definitions or a feature's CLI command extending the CLI's stays outside the core, and routing every such call through `main` would add wiring with no gain.
7. **The page imports only `src/contract/`**: type-only re-exports of the server types it reads, and the response shapes the HTTP adapters build. The contract may re-export from domain, ports and app, never from an adapter.
8. **Workflow kinds are split**: their keys, check and router note stay in `core/domain`; what a kind reads from the store (its page view, an open run's step) is a `KindRuntime` in `core/app`, and a feature adds its own through a `workflowKinds` registry slot (the plans feature, the adaptive kind).
9. **No behaviour change.** The move runs in eleven phases (plan), one PR each, through `team:dev`'s `adaptive-change` workflow. File moves are done by `scripts/move-files.ts`, not by hand. Phases that change code shape record a golden file first.

## Consequences

- A file's place says its layer, and a test keeps it so.
- The engine runs in tests with no database, no disk and no clock (in-memory adapters), once phases 5–7 land.
- Many import lines change: about 580 in tests alone. Parallel work on `src/` conflicts during the move phases; land them quickly and one at a time.
- Agent packages import `defineAgent` from `src/sdk/` after phase 6.
- `core/domain/types.ts` stays as a type-only index of the domain's aggregate files; it breaks no rule and 133 files use it.
- Built in phases 0–10 (PRs #160–#175). Phases 8–10 were finished in the orchestrating session after the agents' Claude login expired.
- Deferred, each needing its own ADR: the outbox event log, supervision, reconcilers, a workflow engine, `web/src/features/`.
