// Rolls turns, chain attempts, dead deliveries and tasks up by agent, thread,
// task or model, for `GET /api/metrics` (redesign step 11, ADR 0115 addendum).
import type Database from "better-sqlite3";
import {
  metricsBudgets,
  metricsFailures,
  metricsSeries,
  metricsTurnRows,
} from "../../../core/app/queries/metrics-series.ts";
import type {
  MetricsBy,
  MetricsCells,
  MetricsQuery,
  MetricsResult,
  MetricsRow,
  MetricsTurnRow,
  MetricsTurnsQuery,
} from "../../../ports/store/metrics.ts";
import type {
  Facts,
  FailFact,
  TaskFact,
  TurnFact,
} from "../../../ports/store/metrics-facts.ts";
import { type MetricsScope, parseScope, readFacts } from "./metrics-facts.ts";
import { combinedCost } from "./thread-stats.ts";

export {
  METRICS_BUCKETS,
  TooManyBuckets,
} from "../../../core/app/queries/metrics-series.ts";
export { type MetricsScope, parseScope };

export const METRICS_BY: readonly MetricsBy[] = [
  "agent",
  "thread",
  "task",
  "model",
];

type Group = { turns: TurnFact[]; fails: FailFact[]; tasks: TaskFact[] };

const sum = <T>(xs: readonly T[], f: (x: T) => number) =>
  xs.reduce((a, x) => a + f(x), 0);

/** Nearest rank over an ascending list. */
function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.max(Math.ceil(p * sorted.length) - 1, 0)] as number;
}

const turnCost = (turns: readonly TurnFact[]) =>
  sum(turns, (t) => t.metrics?.costUsd ?? 0);

/** Cost by the thread list's rule, thread by thread. */
function perThreadCost(g: Group): number {
  const threads = new Map<string, { turn: number; task: number }>();
  const at = (thread: string) => {
    const found = threads.get(thread) ?? { turn: 0, task: 0 };
    threads.set(thread, found);
    return found;
  };
  for (const t of g.turns) at(t.thread).turn += t.metrics?.costUsd ?? 0;
  for (const k of g.tasks) if (k.inRange) at(k.thread).task += k.costUsd;
  return sum([...threads.values()], (v) => combinedCost(v.turn, v.task));
}

function cells(g: Group, costUsd: number): MetricsCells {
  const metrics = g.turns.flatMap((t) => (t.metrics ? [t.metrics] : []));
  const durations = metrics.map((m) => m.durationMs).sort((a, b) => a - b);
  const budgets = g.tasks.filter((k) => k.inRange && k.budgetUsd !== null);
  const peaks = metrics.flatMap((m) =>
    m.peakRssBytes === undefined ? [] : [m.peakRssBytes],
  );
  const cpus = metrics.flatMap((m) =>
    m.cpuSeconds === undefined ? [] : [m.cpuSeconds],
  );
  return {
    costUsd,
    ...(budgets.length > 0 && {
      budgetUsd: sum(budgets, (k) => k.budgetUsd ?? 0),
    }),
    turns: g.turns.length + g.fails.length,
    agents: new Set([...g.turns, ...g.fails].map((t) => t.agent)).size,
    failedTurns: g.fails.length,
    attempts: sum(g.turns, (t) => t.attempts) + sum(g.fails, (f) => f.attempts),
    fallbacks: sum(g.turns, (t) => t.fallbacks),
    tokens: {
      in: sum(metrics, (m) => m.inputTokens),
      cached: sum(metrics, (m) => m.cachedTokens),
      out: sum(metrics, (m) => m.outputTokens),
    },
    durationMs: {
      p50: percentile(durations, 0.5),
      p95: percentile(durations, 0.95),
    },
    ...(peaks.length > 0 && { peakRssBytes: Math.max(...peaks) }),
    ...(cpus.length > 0 && { cpuSeconds: sum(cpus, (c) => c) }),
  };
}

function rowOf(key: string, g: Group, costUsd: number): MetricsRow {
  const models = [
    ...new Set(
      g.turns.flatMap((t) => (t.metrics?.model ? [t.metrics.model] : [])),
    ),
  ];
  const last = g.turns.findLast((t) => t.metrics?.contextTokens !== undefined);
  const m = last?.metrics;
  return {
    key,
    ...cells(g, costUsd),
    models,
    ...(m?.contextTokens !== undefined && {
      context: {
        used: m.contextTokens,
        ...(m.contextWindow !== undefined && { window: m.contextWindow }),
      },
    }),
  };
}

function groupsOf(by: MetricsBy, facts: Facts): Map<string, Group> {
  const groups = new Map<string, Group>();
  const at = (key: string) => {
    const found = groups.get(key) ?? { turns: [], fails: [], tasks: [] };
    groups.set(key, found);
    return found;
  };
  // A task's thread is `task:<id>`; other threads belong to no task.
  const taskOf = new Map<string, string>();
  for (const k of facts.tasks)
    if (!taskOf.has(k.thread)) taskOf.set(k.thread, k.id);
  const keyOf = (f: {
    agent: string;
    thread: string;
    metrics?: { model?: string };
  }) => {
    if (by === "agent") return f.agent;
    if (by === "thread") return f.thread;
    if (by === "task") return taskOf.get(f.thread);
    return f.metrics?.model;
  };
  for (const t of facts.turns) {
    const key = keyOf(t);
    if (key !== undefined) at(key).turns.push(t);
  }
  // A dead message never answered, so it has no model.
  for (const f of facts.fails) {
    const key = by === "model" ? undefined : keyOf(f);
    if (key !== undefined) at(key).fails.push(f);
  }
  for (const k of facts.tasks) {
    if (by === "agent") {
      // Budgets only; a task adds no row of its own to an agent's list.
      groups.get(k.agent)?.tasks.push(k);
    } else if (by !== "model") {
      at(by === "task" ? k.id : k.thread).tasks.push(k);
    }
  }
  return groups;
}

export function metricsRollup(
  db: Database.Database,
  q: MetricsQuery,
): MetricsResult {
  const scope = parseScope(q.scope) ?? { kind: "all" };
  const facts = readFacts(db, scope, q.since);
  const all: Group = facts;
  // An agent's own cost is its turns'; tasks mix in other agents' turns.
  const summaryCost =
    scope.kind === "agent" ? turnCost(all.turns) : perThreadCost(all);
  const rows = [...groupsOf(q.by, facts)].map(([key, g]) =>
    rowOf(
      key,
      g,
      q.by === "thread" || q.by === "task"
        ? perThreadCost(g)
        : turnCost(g.turns),
    ),
  );
  rows.sort((a, b) => b.costUsd - a.costUsd || a.key.localeCompare(b.key));
  return {
    summary: cells(all, summaryCost),
    rows,
    ...(q.bucket && {
      series: metricsSeries(facts, q.bucket, q.since, Date.now()),
      failures: metricsFailures(facts),
      budgets: metricsBudgets(facts),
    }),
  };
}

/** Per-turn rows for one agent, one thread, or both, newest first. */
export function metricsTurns(
  db: Database.Database,
  q: MetricsTurnsQuery,
): { rows: MetricsTurnRow[] } {
  const scope: MetricsScope = q.agent
    ? { kind: "agent", id: q.agent }
    : q.thread
      ? { kind: "thread", id: q.thread }
      : { kind: "all" };
  const facts = readFacts(db, scope, q.since);
  const both = q.agent && q.thread ? q.thread : undefined;
  if (both !== undefined) {
    facts.turns = facts.turns.filter((t) => t.thread === both);
    facts.fails = facts.fails.filter((f) => f.thread === both);
  }
  return { rows: metricsTurnRows(facts, q.limit ?? 50) };
}
