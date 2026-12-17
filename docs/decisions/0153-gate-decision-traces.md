# 0153. Gate decision traces: storage, setting, retention and measured cost

- Status: accepted
- Date: 2026-12-17

## Context

The gate answers with a decision and a rule name. To see why, a reader has to re-run the rules by hand. The design in `docs/design/gate-view/` shows every decision with its base answer, the layer that changed it, the facts it saw and a proof tree of `decide/4`. The tracer that builds the tree (a Prolog meta-interpreter, `rules/core/trace.pl`) was built first; this record is about keeping what it produces, choosing which decisions keep a tree, and what that costs.

## Decision

- **The plain answer is the decision; the trace is evidence.** The gate runs `decide_steps/5` once, then (when the mode asks) the tracer, in the same synchronous block, and compares the two. A different answer, or any error in the tracer or in storing the trace, logs `gate: trace_invalid` or `gate: trace_error` and stores no trace. The plain answer stands: a tracer or trace-store error never turns an allow into a deny, and never loses the audit row (the row is written first, the trace insert has its own catch). Only errors of the plain path (rules load, agent and team checks, the plain query) are `rules_error/0`. A setting that cannot be read means no trace, not a denial.
- **Every decision stores the cheap columns** on its audit row: `facts_json` (the decision facts as `writeq` text), `base_decision` and `base_rule` (the answer of `decide_rule/4`), `layer` and `rules_version` (a sha256 over every consulted rule file), plus a nullable `trace_id`. About 360 bytes a row, 1.3 MB/day at today's volume. The audit table keeps all rows, as before.
- **Layers.** The five steps of `decide/4` are `decide_rule`, `team`, `agent`, `taint`, `grant`, and `layer` is the last one that changed the answer, or `error`. This replaces the three-step `restrict` of the first design: a level change is `team` when the winning rule is named `team:<id>:…`, else `agent`. `LayerStep` in `src/contract/gate.ts` always has five entries.
- **Storage.** Core schema 15 → 19 (feature migrations hold 16-18, so the next feature migration must use 20): the six audit columns (by the existing check-by-column loop, so any older file upgrades and keeps its rows, old rows read null), a `gate_traces (id, audit_seq, created_at, size, trace_gz)` table, and a generic `settings (key, value_json, updated_at)` table. The trace row and the audit row are written in one transaction (`SqliteStore.audit`, also on the buffered native-turn path), the trace after the row so it can name `audit_seq`.
- **Traces are stored gzipped.** `trace_gz` is a BLOB holding `gzipSync` (`node:zlib`) of the trace JSON, and `size` is its length in bytes, so `size` and `stats().bytes` are compressed bytes. `GateTraces.read(id)` gunzips and returns the JSON text; callers never see the BLOB. A failure to compress or to store logs `gate: trace_error: store` and keeps no trace, like any other trace error. Version 19 had not shipped, so the table shape changed within 19 (the column was `trace_json TEXT` in the first draft) and no migration was added. Chosen because of the measured sizes below: raw, 200 MB held about 3 days of non-allow traces; gzipped it holds the whole 30 days.
- **Setting.** `TraceSettings { default: Mode; agents: Record<string, Mode> }`, `Mode = off | non_allow | all`, stored under the key `gate-traces`, missing → `{ default: "non_allow", agents: {} }`, read through the `GateTraceSettings` port on every decision (one indexed read). `parseTraceSettings` validates; a stored value that does not parse reads as the default.
- **Retention (traces only).** After each trace insert: traces older than `--trace-max-days` (default 30) go, then the oldest until the total of the stored (compressed) sizes is at most `--trace-max-mb` (default 200). Their audit rows lose `trace_id` and stay.
- **Default mode: `non_allow` is kept.** Measured below. It writes a trace for the 9% of decisions that are not allows, the ones a reader asks about, and an allow can still be re-evaluated on demand.

## Measured cost

Run with `pnpm tsx scripts/gate-trace-cost.ts` on the golden matrix (19 agents, 5444 decisions, after the memory rules of ADR 0149 joined main) and the live audit table (opened read-only, last 7 days). The machine is a laptop under WSL; numbers are for comparing modes, not absolute. A first run before the memory rules (5064 decisions) gave about 15% smaller traces and the same latencies.

| Latency per decision | median | p95 | max |
| --- | --- | --- | --- |
| plain gate | 1.83 ms | 2.64 ms | 60.3 ms |
| with the audit detail (always on) | 1.56 ms | 2.10 ms | 9.2 ms |
| traced (every decision) | 7.34 ms | 18.28 ms | 39.0 ms |

The always-on detail costs nothing measurable. A trace adds about 5.5 ms at the median and stays under the 50 ms the design allowed at p95. The gate is synchronous, so that time blocks the process; with `non_allow` it is paid on about 9% of decisions.

| Trace JSON size | median | p95 | max |
| --- | --- | --- | --- |
| raw (the JSON the tracer returns) | 240 KB | 460 KB | 912 KB |
| gzip (what the table stores) | 10.0 KB | 20.5 KB | 36.4 KB |

Allows, asks and denies are alike (median 207, 228 and 257 KB raw; 8.6, 10.3 and 11.5 KB gzip), because the tracer walks the same feature list and the same `bash_prefix/2` facts whatever it decides. The design had guessed 2-40 KB; the median is 240 KB raw, above the guessed top. It compresses about 24 to 1.

Projection on the live audit table (3479 allows, 0 asks, 329 denies a day). It weights each live (decision, rule) pair with the matrix sizes for that pair (100% of the live decisions had a pair); "stored" is the gzipped size the cap counts:

| Mode | decisions traced / day | MB/day, raw | MB/day, stored | held at 30 days | days until 200 MB, stored |
| --- | --- | --- | --- | --- | --- |
| `all` | 3808 | 994 | 43.3 | 200 MB (the cap binds) | 4.6 |
| `non_allow` | 329 | 93 | 4.1 | 124 MB | 48.5, so the 30-day cap binds first |
| `off` | 0 | 0 | 0 | 0 | none |

### What the numbers decide

- `non_allow` stays the default. It costs about 5 ms on a minority of decisions and bounds the disk by the cap. `all` is not affordable as a default: gzipped it still fills 200 MB in under five days, so it is for one agent while debugging (`agents: { builder: "all" }`).
- The rule of the plan (keep `non_allow` unless it projects past 50 MB/day at 30-day retention) was crossed raw: 93 MB/day would hold about 2 days under the 200 MB cap. That is why the traces are stored gzipped (see Decision; the human chose it): at 4.1 MB/day the 30 days of non-allow traces take about 124 MB, inside the cap, and the cap only drops traces when `all` is on. The audit rows with their columns stay for all time.
- Cost of the gzip: one `gzipSync` of about 240 KB per stored trace, on the non-allow decisions in the default mode, and one `gunzipSync` per trace read. The time of the gzip is not measured here; the script's latency table covers the tracer, not the store.
- The page's recording hint ("A full trace is 2-40 KB. Allows are about 90%") becomes "about 240 KB (10 KB compressed); allows are about 91% of decisions".

## Consequences

- Every decision carries `GateResult.detail`; `auditDetail(result)` puts it on the audit entry, so all paths (the tool-call chain, the dispatcher's turn check, tasks, the Claude hook) record it.
- Schema 19 is in the core, not a feature migration: `audit` is a core table and the core already adds columns this way (ADR 0128 keeps feature migrations for feature tables).
- `serve` takes `--trace-max-mb` and `--trace-max-days`; the setting itself is changed through the store port now and through the API of the next step.
- Rejected: `prolog_trace_interception/4` (needs debug mode, no OR/AND structure); tracing only on demand (it would trace a rule set and facts that may have changed); a second Prolog engine for read-only evaluation (memory, drift); a settings file next to the database (the server is the only writer, and the setting must apply to the next decision without a reload).
- Extends [0010](0010-store-audit-turns-ids.md), [0033](0033-prolog-decide-clauses.md), [0129](0129-chain-audit-before-execute.md), [0147](0147-rules-by-feature-team-agent.md) and [0148](0148-layered-rule-strengths.md).
