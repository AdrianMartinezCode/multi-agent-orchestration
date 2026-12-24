# SPEC: gate proof traces out of turn steps, bounded step reads

## Goal
A stored turn step and a live `tool_result` event carry only `decision.decision` and `decision.rule`, never `decision.detail`. The type system enforces it. Existing databases are stripped and vacuumed once. `GET /api/agents/:id`, `/api/threads/:id/graph` and `/api/threads/:id/subagents` no longer read every full step.

## Non-goals
Sharding by table, history file, Postgres. Audit and `gate_traces` storage/retention (ADR 0153: 30 days, 200 MB gzipped) unchanged. No change to the gate or `auditDetail` (`core-steps.ts:238-245`). Large args/results stay stored.

## Code path (architect read it; not run)
- `GateResult.detail?: GateDetail` holds `trace` (`src/core/domain/gate.ts:7-37`).
- `TurnStep.tool_call.decision?: GateResult` (`src/core/domain/steps.ts:42`), `LiveEventBody.tool_result.decision?: GateResult` (`src/core/domain/events.ts:32`).
- Three writers copy the whole result into a step and the SSE event: `src/adapters/http/gate-route.ts:111-128`, `src/adapters/mcp/server.ts:109-123`, `src/core/app/runners/native.ts:155-169`.
- Turn commit saves steps unchanged: `src/core/app/commit.ts:61` -> `SqliteSteps.save` (`src/adapters/sqlite/steps.ts:8-16`).
- Task events already safe: `recordTaskToolCalls` copies decision and rule only (`src/core/app/tasks.ts:645-648`).
- Nothing reads `detail` from a step or event.
- Full-step readers: `agentActivity` (`queries/agent-details.ts:71`, last 20 turns), graph/subagents routes (`threads-route.ts:59-63, 79-84`); both need only subagent starts and steps with a `parent` (`core/app/queries/subagents.ts:20-105`).

## Design
1. Stop the write. In `gate.ts`:
```ts
export type StepDecision = { decision: GateDecision; rule: string; detail?: never };
export const stepDecision = (r: GateResult): StepDecision => ({ decision: r.decision, rule: r.rule });
```
`TurnStep.tool_call.decision` and `tool_result.decision` become `StepDecision`. `detail?: never` makes passing a whole `GateResult` a compile error. `ToolOutcome.decision` (`act.ts:91`) stays `GateResult` (audit needs it).
2. Repair as a migration run only by serve (amendments 1 and 2): batched `json_remove(data_json,'$.decision.detail')` on `kind='tool_call'` rows that have it; durable settings flag `steps-vacuum-pending`; after the strip, log, VACUUM, `wal_checkpoint(TRUNCATE)`, delete flag, log time and sizes; busy VACUUM is logged as postponed, never throws, flag stays; nothing runs once the flag is gone. `openDatabase(path, opts?: {log?, repair?})`, log defaulting to `process.stderr.write(line+"\n")` (like `src/main/stack.ts:124-125`). New file `src/adapters/sqlite/compact-steps.ts`; schema version bump (latest today 26 from feedback; check open PRs).
   Recoverability (checked on a copy of `/home/amart/agentbus-bench/agents-2026-12-24.db` before the strip): each step's `detail.trace` should match an audit row with `trace_id` pointing at an existing `gate_traces` row; other detail fields are in `audit` columns (`facts_json`, `base_*`, `layer`, `rules_version`, `action_term`, `schema.ts:286-293`). Count what is not recoverable (pruned `gate_traces`, audit rows without trace_id) for the ADR.
3. Bounded reads. `StepStore.subagentSteps(messageId)`: steps with `kind='tool_call'` and name in SUBAGENT_TOOLS (`subagents.ts:6`, Agent/Task) or `$.parent` not null, in seq order; used by the graph and subagents routes. Agent details: turns carry `stepCount` instead of `steps`; new `GET /api/agents/:id/turns/:messageId/steps` returns `steps.forMessage(messageId)` or 404 when the turn is not that agent's; page (`web/src/components/AgentActivity.tsx:96-128`, collapsed `<details>`) fetches on first open, caches in state, shows "Loading steps...", "No steps stored" uses `stepCount === 0`. Expand/migrate/contract across pieces 4-6.
4. Guard: test that a traced deny with 1 MB trace leaves a step row under 4 KB and agent details under 20 KB, no `steps` key; one `slow request: GET route ms bytes` warning over 1000 ms in `app.ts` middleware near `localAccess` (`app.ts:151`), excluding SSE, watch_task/wait_seconds, `/external/notices`.
5. ADR (next free number, 0176 expected; check `gh pr list`) with before (2.6 GB db, turn_steps 2290 MB, `/api/agents/builder` 370 MB in 28 s, `/api/teams` stalled 41 s, graph 1.3 s for 442 bytes) and after figures; index row in `docs/decisions/README.md`; guide `docs/guides/rules-and-approvals.md`.

## Pieces
1 stop the write; 2 repair migration + measurement; 3 graph/subagents `subagentSteps`; 4 agent details expand (`stepCount`, per-turn route, store-golden re-record); 5 page loads steps on open (browser check via `pnpm sandbox:demo`); 6 contract + guard (drop `steps`, slow-request middleware, tests); 7 docs.

## Piece 1 tests (red first)
`test/step-decision.test.ts`; native-turn test with 1 MB deny trace (stored data_json < 4 KB, step decision equals `{decision:"deny", rule}`); live event has no `detail`.

## Approved amendments (override the spec where they differ)
1. Only `serve` may run the strip and the VACUUM. CLI commands (`src/main/cli-main.ts:204` opens the store) must neither strip nor vacuum, and must not mark the repair done. Keep the repair state in its own durable flag (settings row), NOT in `user_version`, so a CLI open bumping the version cannot skip it. `openDatabase` gets an option such as `{ repair: boolean }` that only the serve path sets. Test: a CLI-style open leaves old rows and the pending state alone; then a serve open repairs them.
2. Strip in batches (by rowid range, each batch its own transaction) instead of one UPDATE, so an interruption keeps progress and the WAL stays small. After VACUUM run `wal_checkpoint(TRUNCATE)` (WAL mode: the file only shrinks at the checkpoint). The test checks the file size on disk.
3. The slow-request warning must not fire for requests that wait on purpose: SSE streams, `watch_task` and `wait_seconds` over MCP, `/external/notices`. The ADR states that a request delayed by another one's blocking is logged too.
4. Pieces 1 and 2 matter most: they are the first commits, self-contained, shippable first.
