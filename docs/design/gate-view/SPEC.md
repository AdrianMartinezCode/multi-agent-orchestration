# SPEC: Gate decision traces, cost measurement and `/api/gate/*` (backend only)

Task t_b8ad66bd (adaptive-change, step spec). Base `main` at `326ecc3`. Approved design: `data/worktrees/ui-designer@task@t_055e2fec/runs/t_9a0c3afe/DESIGN.md` ("Data contract"); the build copies it, `mockup.html` and the three PNGs to `docs/design/gate-view/` in its first commit.

## Goal

Every gate decision stores its base answer, layer, decision facts and rules version, and, per a server-side setting (default `non_allow`), a faithful SLD proof tree of `decide/4` built by a Prolog meta-interpreter. The endpoints of the data contract (with the changes listed below) and two CLI commands serve decisions, traces, rules, explain, re-evaluate and matrix. Tracing never changes a decision and never denies what the plain gate allows.

## Non-goals

- The web page (a UI-team task builds it on these endpoints).
- Editing rules or facts; diffs of old rule file contents.
- Retention of the audit table itself (only traces get a cap).
- Tracing `reach.pl` / `reachable/2`.
- Renaming or restructuring rules beyond the one behaviour-neutral refactor of `decide/4` below.

## Design

**Tier T2** (hexagonal layout with a layer test `test/layers.test.ts`, ADR 0142; written ADR per choice; route modules and CLI command files with one pattern each). Follow conventions; no new layers. Copies: `src/adapters/http/metrics-route.ts`/`db-route.ts` for route modules, `src/adapters/cli/teams-command.ts` for CLI commands, the by-column loop at `src/adapters/sqlite/schema.ts:234-247` for audit columns, `rules/core/gate.pl` comment style for the new `.pl` files.

### D1. Capture: a meta-interpreter with an event log (not `prolog_trace_interception/4`)

New `rules/core/trace.pl` (interpreter) and `rules/core/trace_steps.pl` (layer steps). Reason for the interpreter: it gives clause refs, head bindings and exact cut scope directly; `prolog_trace_interception/4` needs debug mode, reports per-port frames without the OR/AND structure and its availability and cost in swipl-wasm are unknown. The design note (DESIGN.md:267) recommends the same.

- `trace_decide(Agent, Action, Cap, D, R, Events, Steps, Truncated)`: interprets `user:decide/4`. Each port is recorded as a side effect (`assertz(trace_event/…)` plus `flag/3` counters), so failed branches survive backtracking; the tree is rebuilt from the log afterwards (in TS). Events are flat: `ev(Id, Parent, Kind, Port, GoalQ, ExitQ, Pred, Module, File, Line, Index, BindingsQ, Extra)` with every term pre-printed as a string by `format(string(S), '~q', [T])` (writeq, quoted). This is the only shape returned through `engine.once()` (a list of lists of strings/numbers), so no JSON library is needed in wasm.
- Clause resolution: for a user-defined goal `M:G`, `prolog_current_choice(Ch)`, then `clause(M:G, Body, Ref)` per clause; record a clause node with `clause_property(Ref, file(F))`, `line_count(L)` and the clause index (position of `Ref` in `nth_clause(M:G0, I, Ref)` over the unbound head `G0`). Head bindings = the head's variables (from `clause(M:G0, _, Ref)` with `variable_names` unavailable, so named `A1..An` by argument position; contract keeps `name`). A head that does not unify is a clause node with `result: failed, failedAt: head` (found by trying the unbound copy: `clause(M:G0,_,Ref)`, `\+ G = G0` → head failure).
- Cut: `!` in a body calls `prolog_cut_to(Ch)` of its clause's goal frame (exact ISO scope; cut inside `\+`, `->` condition, `findall`, `call/1` is local, as in SWI). The cut node records `pruned` = untried clauses of the parent predicate whose heads unify with the call, plus untried clauses of interpreted goals to its left in the same body, plus, for `member/2` (interpreted, see below), the remaining list elements; `prunedPred` names the predicate with the most pruned alternatives.
- Control and meta: `,/2`, `;/2`, `->/2`, `*->/2`, `\+/1`, `call/1..8`, `M:G`, `findall/3`, `forall/2`, `foldl/4..6`, `catch/3`, `member/2`, `once/1`, `ignore/1` are interpreted (their inner goals become children). `catch/3` is modelled with a real `catch/3` around the interpreted inner goal, so the swallowed error in `level_candidates/5` (gate.pl:196) shows as an `exception` port on the inner node and the recovery goal as a sibling.
- Leaves: any goal whose predicate is `built_in`, `foreign`, or defined in `system`, `lists`, `apply`, `error` other than the interpreted list above, is a `builtin` node called with `call/1` in its module. Dynamic facts (clauses with body `true` and no file) are `fact` nodes with `factSource: "agent" | "decision"` (TS passes the decision-fact predicate names).
- Modules: `M:restrict/3`, `M:uses/1,2`, `M:rule/4` resolve in `agent:<id>`/`team:<id>` with `clause(M:G, B)`; bodies run in M, unqualified goals not defined in M resolve to `user` (SWI default import), mirrored by `predicate_property(M:G, imported_from(I))`. `library_candidate/7` interprets as-is, so the `\+ \+ clause(lib_restrict(...))` probe is a builtin leaf and `lib_restrict/5` an interpreted goal (lib origin).
- Cap: after `Cap` events (default 5000, option `traceNodeCap`) recording stops; the rest of the proof runs with plain `call/1` so the decision still completes; `Truncated` = the id at which it stopped. TS folds runs of ≥ 3 sibling `fact` nodes of one predicate into one node with `collapsed: { count, pred }` (the matched one kept as a child).
- Steps (`trace_steps.pl`): the interpreter calls `step_hook/2` on EXIT of `decide_rule/4` (top-level), each `apply_level/5`, `taint/6`, and on the grant if-then-else in `decide/4`; the hook emits structured `step(...)` events: in/out `(D, R)`, the level module, floor and lock in/out, the candidate list `Cs` and entered list `Es` (from the level's `level_candidates/5` and `findall` exits), the chosen candidate, and the event id. If gate.pl names change, the golden-all-cases test fails (it checks the last step's `out` equals the decision).

### D2. Run plain first, then trace in the same synchronous block (scout Q2)

`createPrologGate` (src/adapters/swipl/gate.ts:33) keeps its synchronous section and adds, after the plain answer:
1. Query `decide_steps/5` (D4) once: gives `D, R` plus `steps(D0-R0, D1-R1, D2-R2)`. Same cost as today's query.
2. If the mode for this agent (setting, D6) wants a trace for this decision, call `trace_decide/8` with the same asserted facts, before any other query. Compare its `D, R` with step 1. Mismatch → `process.stderr.write("gate: trace_invalid …")`, no trace stored. Any throw from the tracer (including cap overflow bugs, JSON assembly) → caught separately, logged as `gate: trace_error`, no trace stored, **the plain answer stands**.
3. Fail closed: only errors of the plain path (load, checkAgent/Team, assert, step 1) produce `rules_error/0`. A tracer error can never turn an allow into a deny. For a `rules_error/0` decision with mode ≠ off, the tracer runs once to capture the exception node (`Trace.error`), best effort.

Reason for not "trace only": the plain answer is the decision; the trace is evidence of it, checked against it every time. Re-interpreting later on demand would trace a possibly changed rule set and different facts.

### D3. Gate result carries the audit extras (scout Q1)

`GateResult` (src/core/domain/gate.ts:4) gets an optional `detail?: GateDetail` = `{ base: {decision, rule}; layer: GateLayer; facts: string[]; rulesVersion: string; trace?: string /* JSON */ }`. `GateLayer = "decide_rule" | "team" | "agent" | "taint" | "grant" | "error"`: the last step that changed `(D, R)`; a level change is `team` when `R1` starts with `team:` else `agent`. `AuditEntry` (src/ports/store/audit.ts:4) gets the same optional fields; `core-steps.ts:230`, `dispatcher.ts:192` and `task-service.ts:138` pass `result.detail` through (one helper `auditDetail(result)` in `src/core/domain/gate.ts`). The trace JSON thus rides with the audit entry, including the buffered native-turn path (commit.ts:55), and `sqlite-store.audit()` inserts the trace row and the audit row in one transaction. `facts` = writeq strings of the **decision facts only** (thread, task, team, granted, capability facts), not the agent facts, which are rebuilt from specs; agent facts are re-derived at re-evaluation.

### D4. One behaviour-neutral refactor of `decide/4`

```prolog
decide(Agent, Action, D, R) :- decide_steps(Agent, Action, _, D, R).
decide_steps(Agent, Action, steps(D0-R0, D1-R1, D2-R2), D, R) :-
    decide_rule(Agent, Action, D0, R0), !, ...same body as today...
```
So the always-on audit columns come from the plain query without duplicating logic. The golden test proves it neutral.

### D5. Read-only evaluation in the same engine, synchronously (scout Q6)

`assertFacts` (engine.ts:179) already retracts every fact predicate ever asserted and asserts the full set on each call, so no state carries between decisions. explain / reevaluate / matrix run in the same synchronous `assert → query → (trace)` block as a live decision, with their own fact set; the next live decision replaces all facts. No second engine (a second swipl-wasm instance doubles memory and consult time and can drift from the live rule set). Rule: never `await` inside that block; a unit test asserts a live decision after an explain with `tainted` sees no `tainted`. Each read-only call also checks `trace_event/…` is empty afterwards (the tracer retracts its log in a `setup_call_cleanup`).

Safe term parsing (scout "input never reaches call/1"): the action string is parsed in Prolog with `catch(term_string(T, S, [syntax_errors(error), variable_names(_)]), E, …)`; a syntax error returns `{ column }` from the error's `string(_, Pos)` context → HTTP 400. The parsed term must then match the closed `action_term/2` shapes (a new `valid_action/1` in trace.pl, one clause per documented shape in gate.pl:27-39, args checked with `atomic/1` or the nested shapes); anything else → 400 `{ error: "action", message }`. The term is only ever bound as `Action` in `decide/4`; decision facts strings get the same parse plus a whitelist of decision-fact functors.

### D6. Storage (scout Q4, Q5, Q7)

- **Audit columns** via the existing by-column loop (schema.ts:234): `facts_json TEXT`, `base_decision TEXT`, `base_rule TEXT`, `layer TEXT`, `rules_version TEXT`, `action_term TEXT` (the action as writeq text, so a decision can be re-evaluated; built in the same query as the decision), `trace_id INTEGER`; plus the same columns in the `CREATE TABLE audit` text. Null for old rows. Reason (Q7): `audit` is a core table and the core already migrates columns this way; a feature migration is for feature tables (ADR 0128).
- **New core tables** in `SCHEMA`: `gate_traces (id INTEGER PRIMARY KEY AUTOINCREMENT, audit_seq INTEGER NOT NULL, created_at TEXT NOT NULL, size INTEGER NOT NULL, trace_gz BLOB NOT NULL)` with index on `audit_seq` (the trace JSON is gzipped; `size` is the compressed size and the unit of the retention cap, ADR 0153), `rules_versions (hash TEXT PRIMARY KEY, files_json TEXT NOT NULL)` (the sha256 of each file behind an audited version, so a re-evaluation names the files that changed), and `settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL)`. `CORE_SCHEMA_VERSION` 15 → 19 (feature migrations hold 16-18; the next feature migration must use 20). Reason (Q4): a generic kv table is the smallest store for one setting and the next; the gate is core, not a feature.
- **Settings**: key `gate-traces`, value `TraceSettings`; missing → `{ default: "non_allow", agents: {} }`. Read through a port `GateTraceSettings` (`src/ports/store/settings.ts`: `get(): TraceSettings; put(s): void`) on each decision (one indexed read). Validation in a pure `parseTraceSettings` in `src/core/domain/gate-traces.ts`.
- **Retention** (Q5): traces only. After each trace insert, if total `size` > `traceMaxBytes` (default 200 MB) or rows older than `traceMaxDays` (default 30) exist, delete oldest traces and null their `trace_id`. Both from serve options with these defaults; the ADR may lower the defaults after measurement. Audit rows are kept (unchanged policy).
- `rules_version`: sha256 over sorted `path:content` of every consulted global, team and agent file, computed in `PrologRules` when it consults (`rules.ts:98`); `RulesVersion.files` = per-file sha256 by repo path.

### D7. ClauseRef paths and origins (scout Q3)

wasm paths map to repo paths: `/rules/<p>` → `rules/<p>`; `/teams/<id>/<f>` → `teams/<id>/rules/<f>`; `/agents/<id>/<f>` → `agents/<id>/rules/<f>`. Origin: `rules/core/*` → `core`, `rules/features/<f>.pl` → `feature:<f>`, `rules/lib/*` → `lib`, team → `team:<id>`, agent → `agent:<id>`. Mapping in one TS function `clauseRefOf(file, line, pred, index)` in `src/adapters/swipl/trace.ts`, unit-tested. Asserted facts have no file: no `clause`, `factSource` instead.

### D8. Endpoints and CLI

One route module `src/adapters/http/gate-api-route.ts` (the existing `gate-route.ts` is the PreToolUse hook; keep it) registered in `app.ts:126` like `metricsRoutes`; read models in `src/adapters/http/gate-view.ts` (filters, paging, decision shape; it sits in adapters because core and ports may not import `src/contract/`) over a store port `GateQueries` (`src/ports/store/gate.ts`); explain/matrix/reevaluate use a `GateExplainer` interface (`src/adapters/swipl/gate-explain.ts`, same reason) implemented in `src/adapters/swipl/explain.ts`. Auth: unchanged `localAccess` (auth.ts:26); under `noAuth`, POST/PUT pass only with the page's `Origin` or the token, which already covers PUT settings (Q4 auth). Entities: the files `PrologRules.version()` lists, grouped by origin (`src/adapters/swipl/entities.ts`); each file's text is split into clauses by `source_clauses/2` (`portray_clause` to string, file order, line from `term_position`), cached per file hash. A clause's `index` there is its position in its file; a rule name comes from the quoted `'name/arity'` in a `decide_rule/4` or `feature_rule/5` head; `restricts` are read from the printed `restrict/3`, `uses/1,2` and `rule/4` clauses. `rules/inventory.json` only tells agent facts from decision facts. `GET /api/gate/rules/affected?rule=|?pred=`: agents through team membership or own folder; `changed7d` from audit counts where `rule` = the rule name and `layer ≠ decide_rule`, last 7 days. Matrix: one synchronous `decide_steps` per cell, no trace, cap 50 agents × 40 actions → 400 above.

CLI `src/adapters/cli/gate-command.ts`: `pnpm cli gate explain <agent> '<term>' [--json] [--fact f]…` (local engine, prints decision, rule, layer strip and an indented tree), `pnpm cli gate trace <id> [--json]` (reads the store). Registered in `adapterRegistry.cli` like `teams-command.ts`.

## Contract changes (to DESIGN.md "Data contract")

1. **LayerStep**: `steps` is always **5**: `"decide_rule" | "team" | "agent" | "taint" | "grant"`. New fields; `fold` removed (no `stricter/3` any more):
   ```ts
   type LayerStep = { step: "decide_rule"|"team"|"agent"|"taint"|"grant";
     in: { decision: D; rule: string } | null; out: { decision: D; rule: string };
     changed: boolean; applied: boolean;        // false: no such level, or locked above
     clause?: ClauseRef; nodeId: number;
     level?: { module: string;                  // "team:dev" | "agent:builder"
       candidates: Candidate[]; entered: Candidate[]; chosen?: Candidate;
       floor: [D, D]; lock: [boolean, boolean]; loosens?: string };   // team/agent only
     strength?: "default"|"firm"|"invariant" }; // decide_rule: core_strength/3
   type Candidate = { decision: D; strength: "default"|"firm"|"invariant";
     name: string; kind: "tighten"|"general"; via: "restrict"|"uses"|"rule"; clause?: ClauseRef };
   ```
   Layer strip copy becomes "1 decide_rule/4 · 2 team:<T> · 3 agent:<id> · 4 taint/6 · 5 grant · Result". Acceptance check 4 reads `allow bash_allowed/2 → kept → kept → ask tainted_thread/1 (changed) → kept`. Check 8 becomes "shows the candidates, entered list, floor and lock with file:line".
2. **Decision.layer** and audit `layer`: `"decide_rule" | "team" | "agent" | "taint" | "grant" | "error"` (was `restrict`). Rule filter `?layer=` accepts the same.
3. **ClauseRef.origin** adds `"lib"`; `file` is the repo path (`rules/core/gate.pl`, `teams/dev/rules/git.pl`), not `rules/gate.pl`.
4. **TraceNode**: adds `factSource?: "agent" | "decision"`; `bindings[].name` is the head argument position (`A1`…) when source names are unknown; `cut.pruned` counts as defined in D1.
5. **Trace**: adds `invalid?: { decision: D; rule: string }` (only on explain/reevaluate responses, where the tracer's own answer differed; the response's `decision`/`rule` are the plain ones). Stored traces are never invalid (not stored).
6. **Entity.kind** adds `"lib"`; ids `core`, `feature:<f>`, `lib`, `team:<id>`, `agent:<id>` (`core:gate` → `core`). `restricts[].via` also lists `uses`/`rule/4` items with a new field `form: "restrict"|"uses"|"rule"` and `strength`.
7. **Explain body**: adds `tainted?: boolean, granted?: boolean` shortcuts (same as adding/removing those decision facts); 400 gets a second kind `{ error: "action", message }` for a parsed term outside the action shapes.
8. **Matrix**: 400 `{ error: "too_large" }` above 50 × 40 cells.
9. **TraceSettings**: unchanged shape; PUT validates modes and agent ids (unknown agent → 400) and returns the stored value.
10. **Recording hint copy** ("A full trace is 2–40 KB. Allows are about 90%"): replaced by the measured numbers from the ADR; `GET /api/settings/gate-traces` adds read-only `stats?: { tracesBytes: number; traces: number; maxBytes: number; maxDays: number }`.

11. **Built differently from the text above (step C).** `Decision.action` is the writeq action term (the action kind for rows from before it was kept); `Decision.layer`, `base` and `rulesVersion` are null for those rows. `Explanation.reEvaluation.originalRulesVersion` is null for them too. `Entity.restricts[].decision` is null for `uses/1,2` (the library rule decides). The explain body's `from` is accepted and ignored (no diff yet). A PUT of `TraceSettings` needs both fields, no others. `Affected.agents[]` has `id`, `through` and `changed7d` only (no `outcome`/`fact`).

## Answers to the scout's open questions

1. **Gate return / trace location**: `GateResult.detail` (D3); the trace JSON travels with the audit entry and is written in the audit transaction to `gate_traces`.
2. **Live vs on demand**: plain first, tracer second in the same synchronous block, compared every time (D2). Re-interpreting later is only "re-evaluation", labelled as such.
3. **ClauseRef file naming**: repo paths, origin derived from the path (D7).
4. **Settings storage and PUT auth**: a core `settings` kv table in the core schema, version 19; PUT under the existing write rule (page Origin or token), no change to auth.ts.
5. **Retention**: traces only, 200 MB or 30 days, whichever first; oldest deleted, `trace_id` nulled; final defaults set in the ADR after measurement.
6. **Isolation**: same engine, synchronous assert-query-retract (D5), safe because `assertFacts` replaces every fact predicate each call.
7. **Audit columns**: by-column loop in schema.ts (D6).

## swipl-wasm verification (not run)

I could not run node here (my shell allows only `ls`/`git` reads). Assumption: `clause/2` and `clause_property/2` (`file/1`, `line_count/1`) work on consulted static and multifile/dynamic predicates in swipl-wasm, including `clause(M:H, B)` in `agent:<id>`/`team:<id>`; gate.pl:215 already relies on `clause/2` for `lib_restrict/5` in production. `prolog_current_choice/1`, `prolog_cut_to/1`, `nth_clause/3` are core SWI predicates and assumed present.
**First commit of build-trace is a probe test** (`test/swipl-reflection.test.ts`) asserting each of these against a consulted temp file in `/rules`, `/agents/x` and `/teams/t`. Fallbacks if a probe fails:
- no `file`/`line_count`: build a clause index at consult time (`read_term/3` with `term_position/1` over each file, `nth` clause per predicate in file order), keyed by `(Module, Name/Arity, Index)`; `PrologRules` stores it.
- no `prolog_cut_to/1`: emulate cut with the catch/throw barrier (`catch(solve_body, cut(Id), true)` per goal frame), slower but same scope; the golden-all-cases test is the guard.
- `clause/2` refused on a module (permission error): consult team/agent files with `:- set_prolog_flag(protect_static_code, false)` (default false in SWI) or declare the module predicates dynamic (already true for `uses`/`rule`; add `dynamic(M:restrict/3)` in engine.ts:105).

## Changes (by build step; one branch, small commits, `pnpm check` green after each)

### Step A: build-trace
- `docs/design/gate-view/` ← DESIGN.md, mockup.html, trace-desktop.png, desktop-full.png, narrow-390.png (first commit).
- `test/swipl-reflection.test.ts`: the probe above.
- `rules/core/gate.pl`: `decide_steps/5` (D4); comment block updated.
- `rules/core/trace.pl` (interpreter, cut, control, leaves, cap, event log; ≤ ~250 lines), `rules/core/trace_steps.pl` (step hooks, `valid_action/1`; ≤ ~120 lines). Add both to `rules/inventory.json` (kind `core`, no decisions) so the inventory/layout tests pass.
- `src/adapters/swipl/trace.ts`: event log → `Trace` (tree assembly, collapsed facts, ClauseRef mapping, steps), pure apart from types; `src/adapters/swipl/trace-query.ts`: runs `trace_decide/8` with bindings.
- `src/contract/gate.ts`: the contract types (with the changes above), the page imports them later.
- `src/core/domain/gate.ts`: `GateLayer`, `GateDetail`, `layerOf(steps)`, `auditDetail`.
- `src/adapters/swipl/gate.ts`: `decide_steps` query, `detail`, optional tracing via an injected `traceMode(agent): Mode` (defaults `off` until step B wires the setting), fail-open-on-tracer-error as in D2.

### Step B: build-store
- `src/adapters/sqlite/schema.ts`: version 19, audit columns, `gate_traces`, `settings`.
- `src/ports/store/audit.ts`: new optional fields; `src/ports/store/settings.ts`; `src/adapters/sqlite/sqlite-store.ts:310` writes columns and trace in one transaction, then retention; new `src/adapters/sqlite/gate-store.ts` (settings get/put, trace read, retention) to keep sqlite-store.ts from growing.
- `core-steps.ts:230`, `dispatcher.ts:192`, `task-service.ts:138`: pass `auditDetail(result)`.
- `src/core/domain/gate-traces.ts`: `TraceSettings`, `parseTraceSettings`, `modeFor(settings, agent, decision)`.
- `src/main/` composition: wire `traceMode` from the settings port; serve options `--trace-max-mb`, `--trace-max-days`.
- `scripts/gate-trace-cost.ts`: runs the golden matrix plain and traced (median, p95 latency), trace JSON size (median, p95, max; raw and gzip via `node:zlib`), and reads `data/agents.db` **read-only** (`new Database(path, { readonly: true })`) for decisions per day, last 7 days, by decision; prints MB/day for `all`, `non_allow`, `off`.
- `docs/decisions/0153-gate-decision-traces.md` (recheck origin/main for the number before merging): interpreter choice, plain-first + compare, storage, retention, measured numbers and the default (keep `non_allow` unless projected > 50 MB/day at 30-day retention, then say so and propose a lower cap).

### Step C: build-api
- `src/core/app/gate-view.ts`, `src/ports/store/gate.ts`, `src/adapters/sqlite/gate-queries.ts` (decisions list/one/trace, affected counts).
- `src/adapters/swipl/explain.ts` (`GateExplainer`: explain, reevaluate, matrix, entities), `src/adapters/swipl/action-parse.ts` (term parse → column; shape check via `valid_action/1`).
- `src/adapters/http/gate-api-route.ts`, registered in `app.ts`; `/api/settings/gate-traces` in the same module.
- `src/adapters/cli/gate-command.ts` + registry line.
- `docs/guides/rules-and-approvals.md`: section "Decision traces" (modes, setting, endpoints, CLI, retention, reading a trace); CLAUDE.md "Gate rules layout" one sentence.

## Tests (write first; `pnpm test <file>`; all run by `pnpm check`)

Step A
1. `test/swipl-reflection.test.ts`: given a file consulted into `/rules`, `agent:x`, `team:t`, when `clause/2`, `clause_property/2`, `nth_clause/3`, `prolog_cut_to/1` are called, then each returns the expected file, line and index.
2. `test/gate-trace-golden.test.ts`: given every case in `test/rules-golden.json` (base and context cases), when traced, then the tracer's `(D, R)` equals the golden answer and the plain answer, the last step's `out` equals it, and `layer` from steps equals `layerOf` from `decide_steps`.
3. `test/gate-trace-cut.test.ts` (temp rules): given `p :- q, !, r.` with three `q` facts, when traced, then one cut node with `pruned` 2 and the later `p` clauses counted; cut inside `\+` and `->` condition is local; `decide_rule/4`'s cut after `feature_rule` reports the remaining `member/2` features.
4. `test/gate-trace-control.test.ts`: `\+`, if-then-else, `findall`, `foldl`, `forall`, `catch` (inner throw shows `exception` port and recovery sibling), builtins as leaves.
5. `test/gate-trace-modules.test.ts`: an agent with `restrict/3`, a team with `rule/4` that loosens and `uses(no_push)`: nodes carry `module` `team:dev`/`agent:x`, ClauseRefs with repo paths and origins `team:dev`, `agent:x`, `lib`; steps 2 and 3 show candidates, floor, lock and `[loosens:…]`.
6. `test/gate-trace-limits.test.ts`: given cap 50, then `truncatedAt` is set and the decision equals plain; 51 `bash_prefix/2` facts collapse to one node with `count`.
7. `test/gate-trace-failsafe.test.ts`: given a tracer that throws (stubbed query) and a plain allow, then the gate returns allow with no trace and logs `trace_error`; given a stubbed tracer answer that differs, then plain stands, no trace, `trace_invalid` logged; given a rules load error, then `rules_error/0` deny as today.
8. `test/rules-golden.test.ts` stays green unchanged (D4 neutral); `src/adapters/swipl/trace.ts` unit tests for ClauseRef mapping and tree assembly from a fixed event list.

Step B
9. `test/schema-v19.test.ts`: given a v18 file with audit rows, when opened, then the six columns exist, old rows read null, `gate_traces` and `settings` exist, `user_version` 19; opening twice is idempotent; a fresh file has the same columns.
10. `test/gate-audit-store.test.ts`: given a decision with detail and trace, when audited, then the row has facts_json, base, layer, rules_version and `trace_id` pointing to the trace; the native buffered path (commit) writes the same.
11. `test/gate-trace-settings.test.ts`: no row → `{ default: "non_allow", agents: {} }`; `modeFor` per agent override; with `non_allow` an allow stores no trace and a deny does; with `off` none; invalid settings rejected.
12. `test/gate-trace-retention.test.ts`: given traces over the byte cap or older than the day cap, when one more is inserted, then the oldest are deleted and their audit `trace_id` is null; audit rows remain.

Step C
13. `test/gate-api.test.ts` (Hono app with a test store and engine): list filters (`agent`, `decision=ask,deny`, `rule`, `layer`, `before`, `limit`) and `next`; `GET :id`; `GET :id/trace` 200 and 404 `{ error: "not_recorded", recordingMode }`.
14. `test/gate-explain-readonly.test.ts`: given audit count N, when explain, reevaluate and matrix run, then audit count is N, `gate_traces` unchanged, and a live decision right after an explain with `tainted` sees no taint; `reEvaluation.sameResult` and `changedFiles` correct after a rule file edit.
15. `test/gate-action-parse.test.ts`: `"tool('Bash',bash('ls'"` → 400 with column; `"halt"` / `"shell(rm)"` → 400 `action`; fact strings outside the whitelist → 400; no input reaches `call/1` (only `decide/4` binding).
16. `test/gate-rules-api.test.ts`: entities list includes core, each feature, lib, each team, each agent with clause counts; `rules/agent:builder` lists restricts with origins; `affected?rule=` lists agents and `changed7d`.
17. `test/gate-settings-api.test.ts`: GET default, PUT valid → stored, PUT unknown mode/agent → 400, PUT without token or page Origin under noAuth → 401.
18. `test/gate-command.test.ts`: `gate explain builder "tool('Bash',bash('git push','git push'))"` prints decision and rule; `gate trace <id>` prints the tree or "not recorded".

## Done when

- `pnpm check` (typecheck server + web, Biome lint, page build, Vitest) green after every commit.
- Test 2 passes over every golden case; `test/rules-golden.test.ts` unchanged and green; `test/layers.test.ts` green.
- ADR 0153 holds the measured latency, size and volume numbers and the default decision; guide updated.
- Reviewer pass on faithfulness (tests 2-6), fail-closed / never-weaker (test 7) and read-only endpoints (test 14).

## Risks and open questions

- swipl-wasm reflection unverified (see above); the probe test decides, fallbacks named.
- Tracing cost: a full trace of a Bash decision walks the features and dozens of `bash_prefix/2` facts; if p95 traced latency exceeds ~50 ms the ADR should say so; the gate is synchronous and blocks the process meanwhile.
- `decide_steps/5` and `trace_steps.pl` couple to gate.pl predicate names; tests 2 and 5 catch drift.
- Head binding names are positional (`A1…`); real source names would need `read_term` with `variable_names` at consult time (deferred).
- Version 19 in core means the next feature migration must be 20; note it in the ADR and the schema comment.
- For the caller: (a) accept the 5-step LayerStep and `layer` values `team`/`agent` instead of `restrict` (recommended; it is what the engine now does); (b) accept trace retention 200 MB / 30 days as the starting default, revised by the measurement (recommended).
