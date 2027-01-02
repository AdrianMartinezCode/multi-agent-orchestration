// What gate decision traces cost (ADR 0153), measured, not guessed:
//   pnpm tsx scripts/gate-trace-cost.ts [--db <path>] [--agents <id,id>] [--days <n>]
// Latency: every case of the golden matrix (test/rules-golden-cases.ts) through
// the plain gate, the gate with its audit detail only, and the gate that traces
// every decision. Size: the trace JSON of each, raw and gzip. Volume: decisions
// per day from the live database, opened READ-ONLY, and the MB/day each trace
// mode would add. It never writes to the database.

// The agent folders load only with the feature ports bound, as the server
// binds them; this import runs before the golden cases read the agents.
import "../test/setup-features.ts";

import { existsSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { PrologEngine } from "../src/adapters/out/swipl/engine.ts";
import { PrologActionPolicy } from "../src/adapters/out/swipl/prolog-action.policy.ts";
import { PrologRules } from "../src/adapters/out/swipl/rules.ts";
import { teamsDirFor } from "../src/core/agent/domain/model/team.ts";
import type { GateDecision } from "../src/core/gate/domain/model/gate-result.ts";
import { AGENTS, casesFor, specs } from "../test/rules-golden-cases.ts";

const ROOT = join(import.meta.dirname, "..");
const DAY_MS = 24 * 60 * 60 * 1000;
const DECISIONS: GateDecision[] = ["allow", "ask", "deny"];

export type Summary = { median: number; p95: number; max: number };

/** Nearest-rank percentile of `values` (0 for none). */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] as number;
}

export const summarize = (values: number[]): Summary => ({
  median: percentile(values, 50),
  p95: percentile(values, 95),
  max: values.length ? Math.max(...values) : 0,
});

export const mean = (values: number[]): number =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;

export type Sample = {
  decision: GateDecision;
  rule: string;
  plainMs: number;
  detailMs: number;
  tracedMs: number;
  /** The trace JSON in bytes, raw and gzip; 0 when the gate kept none. */
  raw: number;
  gzip: number;
  /** The audit columns' text (facts, base, layer, version) in bytes. */
  columns: number;
};

/** Runs the matrix for `agentIds` (default every agent). */
export async function measure(agentIds?: string[]): Promise<Sample[]> {
  const engine = await PrologEngine.start();
  const rules = new PrologRules(
    engine,
    join(ROOT, "agentbus", "rules"),
    AGENTS,
    teamsDirFor(AGENTS),
  );
  let grant = false;
  const base = { rules, agents: () => specs, granted: () => grant };
  const plain = new PrologActionPolicy(base);
  const detail = new PrologActionPolicy({ ...base, traceMode: () => "off" });
  const traced = new PrologActionPolicy({ ...base, traceMode: () => "all" });
  const out: Sample[] = [];
  for (const spec of specs) {
    if (agentIds && !agentIds.includes(spec.id)) continue;
    for (const [, make] of casesFor(spec.id)) {
      const { granted = false, ...made } = make(spec);
      grant = granted;
      const input = {
        agent: spec.id,
        action: { kind: "turn" as const },
        spec,
        ...made,
      };
      const time = async (gate: typeof plain) => {
        const t0 = performance.now();
        const result = await gate.decide(input);
        return { result, ms: performance.now() - t0 };
      };
      const p = await time(plain);
      const d = await time(detail);
      const t = await time(traced);
      const json = t.result.detail?.trace ?? "";
      const dd = d.result.detail;
      out.push({
        decision: p.result.decision,
        rule: p.result.rule,
        plainMs: p.ms,
        detailMs: d.ms,
        tracedMs: t.ms,
        raw: Buffer.byteLength(json),
        gzip: json ? gzipSync(json).length : 0,
        columns: dd
          ? Buffer.byteLength(
              JSON.stringify([dd.facts, dd.base, dd.layer, dd.rulesVersion]),
            )
          : 0,
      });
    }
  }
  return out;
}

export type Volume = {
  /** The decisions of the window by decision and rule. */
  rows: { decision: string; rule: string; n: number }[];
  /** Days the window really covers (at most `days`, at least 1). */
  covered: number;
};

/** The audit table's last `days`, by decision and rule; the file is opened read-only. */
export function readVolume(path: string, days: number, now: Date): Volume {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    const since = new Date(now.getTime() - days * DAY_MS).toISOString();
    const rows = db
      .prepare(
        `SELECT decision, rule, COUNT(*) AS n FROM audit
         WHERE created_at >= ? GROUP BY decision, rule`,
      )
      .all(since) as Volume["rows"];
    const first = db
      .prepare("SELECT MIN(created_at) AS at FROM audit WHERE created_at >= ?")
      .get(since) as { at: string | null };
    const span = first.at
      ? (now.getTime() - new Date(first.at).getTime()) / DAY_MS
      : days;
    return { rows, covered: Math.min(days, Math.max(1, span)) };
  } finally {
    db.close();
  }
}

export type Projection = {
  perDay: Record<GateDecision, number>;
  /**
   * MB per day by mode, for the traces as stored (gzipped, the unit of the
   * retention cap, ADR 0153) and for the audit columns.
   */
  mb: { all: number; non_allow: number; off: number; columns: number };
  /** The same traces before gzip. */
  rawMb: { all: number; non_allow: number };
  /** Share of the window's decisions whose (decision, rule) the matrix has. */
  matched: number;
};

/**
 * The traces' MB/day under each mode, gzipped and raw. A decision's size is the
 * matrix mean for its decision and rule when the matrix has one, else the mean
 * of its decision.
 */
export function project(samples: Sample[], volume: Volume): Projection {
  const sizes = (pick: (s: Sample) => number) => {
    const byRule = new Map<string, number[]>();
    const byDecision = new Map<string, number[]>();
    for (const s of samples) {
      for (const [map, key] of [
        [byRule, `${s.decision} ${s.rule}`],
        [byDecision, s.decision],
      ] as const) {
        map.set(key, [...(map.get(key) ?? []), pick(s)]);
      }
    }
    return { byRule, byDecision };
  };
  const stored = sizes((s) => s.gzip);
  const raw = sizes((s) => s.raw);
  const perDay: Record<GateDecision, number> = { allow: 0, ask: 0, deny: 0 };
  const bytes = { all: 0, non_allow: 0 };
  const rawBytes = { all: 0, non_allow: 0 };
  let matched = 0;
  let total = 0;
  for (const r of volume.rows) {
    const decision = r.decision as GateDecision;
    if (!DECISIONS.includes(decision)) continue;
    total += r.n;
    perDay[decision] += r.n / volume.covered;
    if (stored.byRule.has(`${r.decision} ${r.rule}`)) matched += r.n;
    for (const [from, into] of [
      [stored, bytes],
      [raw, rawBytes],
    ] as const) {
      const exact = from.byRule.get(`${r.decision} ${r.rule}`);
      const size = mean(exact ?? from.byDecision.get(r.decision) ?? []);
      const perDaySize = (r.n / volume.covered) * size;
      into.all += perDaySize;
      if (decision !== "allow") into.non_allow += perDaySize;
    }
  }
  const mb = (b: number) => b / (1024 * 1024);
  const allPerDay = perDay.allow + perDay.ask + perDay.deny;
  return {
    perDay,
    mb: {
      all: mb(bytes.all),
      non_allow: mb(bytes.non_allow),
      off: 0,
      columns: mb(allPerDay * mean(samples.map((s) => s.columns))),
    },
    rawMb: { all: mb(rawBytes.all), non_allow: mb(rawBytes.non_allow) },
    matched: total ? matched / total : 0,
  };
}

const ms = (n: number) => n.toFixed(2);
const kb = (n: number) => (n / 1024).toFixed(1);

/** The report as text: three tables. */
export function format(
  samples: Sample[],
  volume: Volume | undefined,
  retention: { maxMb: number; maxDays: number },
): string {
  const lines: string[] = [];
  const line = (s = "") => lines.push(s);
  line(`Matrix: ${samples.length} decisions`);
  line();
  line("Latency per decision (ms)      median      p95      max");
  for (const [name, pick] of [
    ["plain", (s: Sample) => s.plainMs],
    ["with audit detail", (s: Sample) => s.detailMs],
    ["traced (all)", (s: Sample) => s.tracedMs],
  ] as const) {
    const v = summarize(samples.map(pick));
    line(
      `  ${name.padEnd(26)}${ms(v.median).padStart(8)}${ms(v.p95).padStart(9)}${ms(v.max).padStart(9)}`,
    );
  }
  line();
  line("Trace JSON size (KB)            median      p95      max");
  const groups: [string, Sample[]][] = [
    ["all decisions", samples],
    ...DECISIONS.map(
      (d) => [d, samples.filter((s) => s.decision === d)] as [string, Sample[]],
    ),
  ];
  for (const [name, group] of groups) {
    for (const [kind, pick] of [
      ["raw", (s: Sample) => s.raw],
      ["gzip", (s: Sample) => s.gzip],
    ] as const) {
      const v = summarize(group.map(pick));
      line(
        `  ${`${name} ${kind} (n=${group.length})`.padEnd(26)}${kb(v.median).padStart(8)}${kb(v.p95).padStart(9)}${kb(v.max).padStart(9)}`,
      );
    }
  }
  line(
    `  audit columns per row: ${mean(samples.map((s) => s.columns)).toFixed(0)} bytes (mean)`,
  );
  if (volume) {
    const p = project(samples, volume);
    const n = (d: GateDecision) => p.perDay[d].toFixed(0);
    line();
    line(
      `Volume, last ${volume.covered.toFixed(1)} days of the live audit table`,
    );
    line(
      `  decisions/day: allow ${n("allow")}, ask ${n("ask")}, deny ${n("deny")}  (${(p.matched * 100).toFixed(0)}% matched to a matrix rule)`,
    );
    line("  mode        raw MB/day  stored MB/day  held (MB)  days to cap");
    for (const mode of ["all", "non_allow", "off"] as const) {
      const perDay = p.mb[mode];
      const rawPerDay = mode === "off" ? 0 : p.rawMb[mode];
      const held = Math.min(perDay * retention.maxDays, retention.maxMb);
      const toCap = perDay > 0 ? (retention.maxMb / perDay).toFixed(1) : "none";
      line(
        `  ${mode.padEnd(10)}${rawPerDay.toFixed(1).padStart(11)}${perDay.toFixed(2).padStart(15)}${held.toFixed(1).padStart(11)}${toCap.padStart(13)}`,
      );
    }
    line(`  audit columns alone: ${p.mb.columns.toFixed(3)} MB/day`);
    line(
      `  (stored = gzipped, what the cap counts; held = stored MB/day x ${retention.maxDays} days, capped at ${retention.maxMb} MB)`,
    );
  }
  return lines.join("\n");
}

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

/** Runs the whole measurement and returns the report. */
export async function report(opts: {
  db?: string;
  agents?: string[];
  days?: number;
  now?: Date;
}): Promise<string> {
  const samples = await measure(opts.agents);
  const db = opts.db ?? join(ROOT, "data", "agents.db");
  const volume = existsSync(db)
    ? readVolume(db, opts.days ?? 7, opts.now ?? new Date())
    : undefined;
  return format(samples, volume, { maxMb: 200, maxDays: 30 });
}

if (process.argv[1] === import.meta.filename) {
  const agents = arg("agents")?.split(",");
  const days = arg("days");
  const db = arg("db");
  console.log(
    await report({
      ...(db && { db }),
      ...(agents && { agents }),
      ...(days && { days: Number(days) }),
    }),
  );
}
