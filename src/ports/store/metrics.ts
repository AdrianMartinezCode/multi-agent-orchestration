// The shapes `GET /api/metrics` and `GET /api/metrics/turns` return: turns,
// chain attempts, dead deliveries and tasks rolled up by agent, thread, task
// or model (redesign steps 11 and 12, ADR 0115 addendum).

export type MetricsBucket = "30m" | "1h" | "1d";

/** One bucket, `at` being its start (UTC, ISO). Turns include the failed ones. */
export type SeriesPoint = {
  at: string;
  /** What the turns in it cost (turn cost only, never task cost). */
  costUsd: number;
  turns: number;
  failed: number;
};

export type FailureRow = {
  at: string;
  /** `delivery`: the message died. `turn`: the turn went through after a try failed. */
  kind: "turn" | "delivery";
  agent: string;
  thread: string;
  text: string;
};

export type BudgetRow = { task: string; costUsd: number; budgetUsd: number };

/** One turn, or one message that died; the fields a source did not report are absent. */
export type MetricsTurnRow = {
  message: string;
  agent: string;
  thread: string;
  at: string;
  failed: boolean;
  model?: string;
  attempts: number;
  fallbacks: number;
  tokens?: { in: number; cached: number; out: number };
  costUsd?: number;
  durationMs?: number;
  context?: { used: number; window?: number };
  rssBytes?: number;
  peakRssBytes?: number;
  cpuSeconds?: number;
  error?: string;
};

export type MetricsBy = "agent" | "thread" | "task" | "model";

export type MetricsQuery = {
  by: MetricsBy;
  /** `all` (default), `thread:<id>`, `agent:<id>` or `task:<id>`. */
  scope?: string;
  /** ISO time: turns and failures from then on. */
  since?: string;
  /** Adds `series`, `failures` and `budgets` to the result. */
  bucket?: MetricsBucket;
};

/** The numbers every summary and row carries. */
export type MetricsCells = {
  /** Never turn cost plus task cost; see `combinedCost`. */
  costUsd: number;
  /** Sum of the budgets of the tasks in range; absent when none has one. */
  budgetUsd?: number;
  /** Committed turns plus dead messages. */
  turns: number;
  agents: number;
  /** Messages that died after at least one try. */
  failedTurns: number;
  /** Chain candidates tried, plus the tries of dead messages. */
  attempts: number;
  /** Candidates after the first that answered. */
  fallbacks: number;
  tokens: { in: number; cached: number; out: number };
  /** Nearest-rank percentiles of committed turns' duration; 0 with none. */
  durationMs: { p50: number; p95: number };
  /** Highest memory any Claude turn reached; absent when none reported. */
  peakRssBytes?: number;
  /** CPU time summed over Claude turns; absent when none reported. */
  cpuSeconds?: number;
};

export type MetricsRow = MetricsCells & {
  key: string;
  /** The models that answered, in the order first seen. */
  models: string[];
  /** The agent's own `model:` (a chain as written); set by the route for by=agent. */
  configured?: string;
  /** Context of the group's last turn that reported one. */
  context?: { used: number; window?: number };
};

export type MetricsResult = {
  summary: MetricsCells;
  rows: MetricsRow[];
  /** With a `bucket`: every bucket of the range, oldest first; empty with no turns. */
  series?: SeriesPoint[];
  /** With a `bucket`: the 50 newest failures. */
  failures?: FailureRow[];
  /** With a `bucket`: tasks in range that have a budget. */
  budgets?: BudgetRow[];
};

export type MetricsTurnsQuery = {
  agent?: string;
  thread?: string;
  since?: string;
  /** Default 50. */
  limit?: number;
};

export interface MetricsQueries {
  /** Turns, attempts, failures and cost rolled up by agent, thread, task or model. */
  metrics(query: MetricsQuery): MetricsResult;
  /** Per-turn rows for an agent or thread, newest first. */
  metricsTurns(query: MetricsTurnsQuery): { rows: MetricsTurnRow[] };
}
