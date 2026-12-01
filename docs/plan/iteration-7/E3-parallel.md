# E3. Agent kinds and parallel turns

Status: planned
Depends on: none
Read first: [README decisions 4, 5](README.md), [ADR 0040](../../decisions/0040-subconversations-and-agent-kinds.md), ADR [0002](../../decisions/0002-sqlite-durable-queue.md), [0014](../../decisions/0014-atomic-turn-commit.md), [0020](../../decisions/0020-routes-and-dispatcher.md), [0036](../../decisions/0036-lease-renewal-deferred.md), `src/dispatcher.ts`, `src/store/sqlite-store.ts` (`claimNext`), `src/cli/run.ts`, `src/events.ts`

## Goal

Different instances work at the same time; one instance never runs two turns at once.

## Scope

- Frontmatter `kind: static | instantiated` (default `static`) → fact `kind(Agent, K)`, shown in details.
- `claimNext` skips a queued message when its instance is busy: for a static agent, any claimed message to that agent; for an instantiated agent, a claimed message to that agent in the same thread. The agent's kind comes from a lookup the dispatcher passes (the store does not read agent folders).
- Dispatcher: `runParallel(n)` keeps up to `n` turns running, claiming whenever a slot frees; `runOnce` and `runUntilIdle` stay for tests and `run --once`. A `rules_error` pause stops new claims until the rules load; running turns finish.
- CLI: `run` and `serve` take `--parallel <n>` (default 4); `--parallel 1` is today's behaviour.
- Server state: an agent's card shows `thinking` while any of its turns runs, plus the number running (`running: 2`); `stateAfter` counts per agent.
- Agents: `researcher` becomes `instantiated`; a `monitor` example agent (native, static) with a schedule in `config/events.example.json`.
- ADR 0036's deferral is restated for parallel turns in one process.

## Acceptance

- [ ] Store test: a static agent's second message is not claimed while the first is claimed; an instantiated agent's message in another thread is; one in the same thread is not.
- [ ] Dispatcher test with fake models that wait: two instantiated turns overlap (both started before either finished); a static agent's never do; `--parallel 1` never overlaps.
- [ ] Events and server test: two running turns of one agent show `thinking` with `running: 2`, then `idle`.

## ADRs to write

- An instance is (agent, thread); static and instantiated kinds (README decision 4).
- Parallel turns in one process; lease renewal still deferred (README decision 5).
