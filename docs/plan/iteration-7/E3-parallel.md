# E3. Agent kinds and parallel turns

Status: done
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

- [x] Store test: a static agent's second message is not claimed while the first is claimed; an instantiated agent's message in another thread is; one in the same thread is not.
- [x] Dispatcher test with fake models that wait: two instantiated turns overlap (both started before either finished); a static agent's never do; `--parallel 1` never overlaps.
- [x] Events and server test: two running turns of one agent show `thinking` with `running: 2`, then `idle`.

## ADRs to write

- [0049](../../decisions/0049-instances-and-agent-kinds.md): an instance is (agent, thread); static and instantiated kinds (README decision 4).
- [0050](../../decisions/0050-parallel-turns.md): parallel turns in one process; lease renewal still deferred (README decision 5).

## As built

- **Kinds:**
  - `kind` frontmatter: `AgentKind` in `src/types.ts`, `KINDS` and the check in `src/frontmatter.ts`.
  - `AgentSpec.kind` is set only for `instantiated`.
  - `kind/2` for every agent in `src/prolog/facts.ts`, declared dynamic in `rules/gate.pl`. No rule uses it yet; it is in the facts and the details panel.
- **Claim:** `claimNext(agent?, { instantiated })` adds a `NOT EXISTS` over claimed messages to the same agent (same thread for listed agents; `json_each` over the list) to the existing oldest-first subquery.
- **Dispatcher:** `instantiated` dep, `claim()`, and `runUntilIdle({ maxTurns, parallel, pollMs, onTick })`.
  - It keeps a set of running promises and refills slots on each finish. It races the running turns against a poll timer while slots are free.
  - A `paused` outcome stops new claims.
  - `runOnce` is unchanged apart from the claim.
- **CLI:**
  - `--parallel` (1–64, default 4) on `run` and `serve`, in `src/cli/main.ts`.
  - `pollForever` runs `runUntilIdle` with `onTick: fireSchedules`.
  - `run --once` keeps not firing schedules.
  - `stack.ts` reads the instantiated agents from the folders.
- **Events and state:**
  - `messageId` on `model_call` and `tool_result` (native loop, Claude runner, `/gate`, agentbus).
  - `stateAfter(e, before)` now counts `{ last, running }`, and `runState` derives the shown state.
  - `/api/agents` gives `running`.
  - The page's `thinking` is keyed by message id. `runningTurns`, the card label `thinking · N` and one thinking line per running turn are new.
- **Agents:** `researcher` has `kind: instantiated`. There is a new `agents/monitor` (native, static) and a `heartbeat` schedule (every 15 minutes) in `config/events.example.json`. For the checklist, set it to `1m`.
- **Tests:**
  - `test/store.test.ts`: static busy across threads, instantiated per thread, unlisted counts as static. The FIFO test completes the first message.
  - `test/parallel.test.ts`, with models that wait 40 ms:
    - instantiated turns in two threads overlap, and so do two agents;
    - the same thread and a static agent never overlap;
    - `parallel: 1` runs in queue order with no overlap;
    - at most `parallel` run;
    - `/api/agents` shows `thinking` with `running: 2`, then `idle`.
  - `test/events.test.ts`: run counting.
  - `web/test/model.test.ts`: two turns of one agent in two threads, the event placed by `messageId`, thinking until the last one ends.
  - `test/cli.test.ts`: bad `--parallel`.
  - Snapshot and expectation updates for `kind/2` and `running`.
- **Real run (`serve`, real Claude Code):** two questions to `researcher` in threads `p1` and `p2`.
  - `/api/agents` showed `thinking 2`.
  - Both `ls -A` calls were gated in the same second, and both outputs came in the same second.
  - Both turns ran in the shared researcher worktree; E4 separates them.
