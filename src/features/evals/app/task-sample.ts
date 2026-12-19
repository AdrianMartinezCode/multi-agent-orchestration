// `sample_tasks` (ADR 0168 §1): which tasks of a target the evals team reads for
// error analysis. Weighted to failure signals, with a few plain completed tasks
// for contrast. Pure: the facts come from the store, which leaves out every eval
// trial, so a held-out one is never named here (ADR 0167).
import type { ScorecardFact } from "../ports/store.ts";

export const DEFAULT_SAMPLE = 10;
export const MAX_SAMPLE = 50;

/** The order signals are taken in; timeouts come last, as they are the most common (ADR 0168 watch). */
const PRIORITY = [
  "failed",
  "rated-below-good",
  "cancelled",
  "stalled",
  "timeout",
  "retried",
] as const;
type Signal = (typeof PRIORITY)[number];

export type SampledTask = {
  id: string;
  agent: string;
  state: string;
  createdAt: string;
  /** The failure signals the task has, or `["contrast"]` for a completed task with none. */
  signals: string[];
};

export type TaskSampleView = {
  tasks: SampledTask[];
  /** Finished tasks looked at, and how many of them had a signal. */
  considered: number;
  withSignal: number;
};

/** The failure signals of one scored task, in priority order. */
export function signalsOf(f: ScorecardFact): Signal[] {
  const has: Record<Signal, boolean> = {
    failed: f.state === "failed",
    "rated-below-good": f.rating === "bad" || f.rating === "mixed",
    cancelled: f.state === "canceled",
    stalled: f.stalls > 0,
    timeout: f.timeouts > 0,
    retried: f.retries > 0,
  };
  return PRIORITY.filter((s) => has[s]);
}

const FINISHED = ["completed", "failed", "canceled"];

/** Newest first; ties keep the order of the facts. */
const newestFirst = (a: ScorecardFact, b: ScorecardFact) =>
  a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;

/**
 * Up to `n` tasks: the tasks with a signal, taken in turns from each kind of
 * first signal (newest first) so no kind crowds out the others, and about a
 * fifth of `n` completed tasks with no signal.
 */
export function pickSignalTasks(
  facts: readonly ScorecardFact[],
  n: number,
): TaskSampleView {
  const done = facts.filter((f) => FINISHED.includes(f.state));
  const marked = done.map((f) => ({ f, signals: signalsOf(f) }));
  const withSignal = marked.filter((m) => m.signals.length > 0);
  const contrastSlots = n >= 2 ? Math.max(1, Math.floor(n / 5)) : 0;
  const slots = n - contrastSlots;

  const groups = PRIORITY.map((s) =>
    withSignal
      .filter((m) => m.signals[0] === s)
      .sort((a, b) => newestFirst(a.f, b.f)),
  );
  const picked: typeof withSignal = [];
  for (let round = 0; picked.length < slots; round++) {
    const next = groups.flatMap((g) => g.slice(round, round + 1));
    if (next.length === 0) break;
    picked.push(...next.slice(0, slots - picked.length));
  }

  const contrast = marked
    .filter((m) => m.signals.length === 0 && m.f.state === "completed")
    .sort((a, b) => newestFirst(a.f, b.f))
    .slice(0, contrastSlots);

  const view = (m: { f: ScorecardFact; signals: string[] }): SampledTask => ({
    id: m.f.id,
    agent: m.f.agent,
    state: m.f.state,
    createdAt: m.f.createdAt,
    signals: m.signals,
  });
  return {
    tasks: [
      ...picked.map(view),
      ...contrast.map((m) => view({ ...m, signals: ["contrast"] })),
    ],
    considered: done.length,
    withSignal: withSignal.length,
  };
}
