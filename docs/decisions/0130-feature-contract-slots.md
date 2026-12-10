# 0130. Feature contract slots from the feedback move

- Status: accepted
- Date: 2026-12-10

## Context

ADR 0128 sketched the feature contract (`src/features/types.ts`) before any feature used it. Phase 2 moved feedback (ADR 0126) into `src/features/feedback/` as the first feature, and every hub that named feedback (tools, gate facts and terms, frontmatter, schema, routes, CLI, `/mcp/external`, notices) had to read it from the registry instead. That needed slots the sketch did not have.

## Decision

The contract gains these slots; a later feature uses them as they are.

- **Facts.** `Fact` is the Prolog fact `{ name, args }`. A feature gives `facts(spec)` for one agent and lists the predicate names in `factNames`; asserting a name it did not list throws.
- **Fields.** `FieldSpec.specKey` names the `AgentSpec` key a frontmatter field sets (`handles_feedback` sets `handlesFeedback`), left out when false or unset, so the spec and `GET /api/agents/:id` keep their shape.
- **Tools.** `FeatureTool.offered(spec)` decides whether an agent sees the tool (all agents when unset). A call to a tool not offered still reaches the gate. `term(action, input)` gives the Prolog action list; the registry's `terms` map finds it by action kind. One feature may map several tools to one kind; two features may not share a kind.
- **Actions.** A feature tool makes a `FeatureAction` (`kind` plus fields, with a type-only brand). `isFeatureAction` (a lookup in `terms`) narrows core switches back to core `Action`, so `Action` no longer lists feature members.
- **Gate input.** `core:gate` builds the gate input when it runs, so facts any `guards` step added (a feature's `prepare` and `facts`) reach the gate.
- **External.** `ExternalPart { tools, instructions, taskView, noticeHint }`: tools on `/mcp/external`, a paragraph of the server instructions, extra `get_task` keys, and a hint on notices about a finished task. `ExternalTool.call(deps, caller, args, session)` gets the calling session for subscriptions.
- **CLI, routes, migrations.** `CliCommand { name, usage, run }`; `routes(app, deps)` on the Hono app; `Migration { version, up }` with a global `user_version`, run after the core schema and idempotent. Feedback's v17 SQL is such a migration; `CORE_SCHEMA_VERSION` is 16.
- **Lazy registry.** `registry` is built on first use, not at module load. Features import core modules that import the registry, so at load time some exports in the cycle are not set yet. Core code that a feature can pull in while loading reads such exports on use, not in top-level constants (the common frontmatter fields, the notice level enum, the adaptive kind's keys).

## Consequences

No core file names feedback, except the feedback store and its events in `src/store/` (kept in core by decision) and the registry's import of the feature. The golden tests (`test/chain/golden*.json`, `test/golden.json`, `test/features/feedback-golden.json`) are unchanged. Top-level constants built from imports are a load-order hazard in any module a feature reaches; phase 9's core-imports test does not catch them, the suite does.
