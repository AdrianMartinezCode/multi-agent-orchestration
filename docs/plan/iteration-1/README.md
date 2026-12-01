# Iteration 1 plan: two agents, a durable queue, a CLI

Scope and checklist come from [architecture.md § Iteration 1](../../architecture.md#iteration-1-two-agents-a-durable-queue-a-cli). This folder splits that scope into epics that can be built and reviewed one at a time.

## Epics

| # | Epic | Owns | Depends on |
| --- | --- | --- | --- |
| E0 | [Scaffold and shared types](E0-scaffold-and-types.md) | `package.json`, tooling, `pnpm check`, `src/types.ts` | none |
| E1 | [Durable store](E1-store.md) | `src/store.ts`, `test/store.test.ts` | E0 |
| E2 | [Agent folder](E2-agent-folder.md) | `src/agent.ts`, `test/agent.test.ts` | E0 |
| E3 | [Gate](E3-gate.md) | `src/gate.ts`, `test/gate.test.ts` | E0 |
| E4 | [Model adapter](E4-model.md) | `src/model.ts`, `src/fake-model.ts`, `config/models.json` | E0 |
| E5 | [Agent loop](E5-loop.md) | `src/loop.ts`, `src/tools.ts`, `test/loop.test.ts` | E1–E4 |
| E6 | [CLI and sample agents](E6-cli-and-agents.md) | `src/cli.ts`, `agents/planner`, `agents/writer` | E5 |

```
E0 ──┬── E1 ──┐
     ├── E2 ──┤
     ├── E3 ──┼── E5 ── E6
     └── E4 ──┘
```

E1–E4 touch separate files and only share `src/types.ts`, so they can be built in parallel once E0 is merged. If an epic needs a type change, change `types.ts` in its own small commit first.

## Iteration checklist → epic

| Checklist item (architecture.md) | Proven by |
| --- | --- |
| 1. `pnpm test` passes with `FakeModel` (reply out, denied send logged with rule, redelivery after restart) | E1, E3, E5 tests |
| 2. `cli send planner "..."` prints a message id | E6 |
| 3. `run --once` goes planner → writer → planner and stops | E6 (manual, real model) + E5 test (FakeModel) |
| 4. `log` shows the chain | E6 |
| 5. Editing writer's `agent.md` changes its next reply with no restart | E2 test + E6 manual |
| 6. Removing writer from planner's `can_message` makes `log` show "denied by can_message" | E3 + E5 + E6 |
| 7. Killing the process mid-run loses no messages | E1 test + E6 manual |

## Working rules for every epic

- Read `architecture.md` and the ADRs listed in the epic first.
- Build only what the epic lists. Anything else goes under "Open questions" in the epic file or the deferred list.
- A design choice not already covered by an ADR gets a new ADR (each epic names the likely ones).
- `pnpm check` green before each commit; small commits.
- When an epic is done, tick its acceptance boxes in its file.

## Cross-cutting decisions made in this plan

These fill gaps the architecture leaves open. Each needs an ADR in the epic that first implements it.

1. **Gate decisions are persisted** in an `audit` table (`agent`, `action`, `args`, `decision`, `rule`, `message_id`, `created_at`). `log` reads messages and audit rows together. The architecture lists an audit log under Store; this makes it concrete. (ADR in E1.)
2. **A turn's effects commit atomically.** Outgoing messages, the turn record and `complete(messageId)` are written in one SQLite transaction. A crash before commit replays the whole turn; a crash after it replays nothing. This is how "replay the whole turn, made idempotent" is met. (ADR in E5.)
3. **`remember` is the only non-transactional effect** (it writes a file). On replay it may append the same note twice; notes are tagged with the message id and skipped if already present. (Covered in E5's ADR.)
4. **Tool calls use the OpenAI tool-calling format**, normalised by the adapter into our own `TurnEvent` type so the loop never sees provider shapes. (ADR in E4.)

## Follow-ups

- [x] **Split `src/store.ts`** into `src/store/`: `types.ts` (interface and domain types), `schema.ts` (DDL and `openDatabase`), `rows.ts` (row shapes and mapping), `log.ts` (`readLog`), `sqlite-store.ts` (`SqliteStore`). `src/store.ts` re-exports them, so imports and `test/store.test.ts` are unchanged.
