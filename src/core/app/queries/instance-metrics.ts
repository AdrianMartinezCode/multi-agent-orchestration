// What each agent instance (agent, thread) used over all its turns (ADR 0057).

import type { ThreadTurnMetrics } from "../../../ports/store/thread.ts";
import type { TurnMetrics } from "../../domain/metrics.ts";

export type InstanceMetrics = {
  agent: string;
  /** Committed turns of the agent in the thread. */
  turns: number;
  /** Turns that stored metrics (older turns have none). */
  measured: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  /** Sum over turns that reported a cost. */
  costUsd?: number;
  durationMs: number;
  /** Sum of the `claude` process CPU time over turns (Claude agents). */
  cpuSeconds?: number;
  /** Highest memory any turn's `claude` process reached (Claude agents). */
  peakRssBytes?: number;
  /** The latest measured turn: its context is where the instance stands now. */
  last?: TurnMetrics;
  lastAt?: string;
};

const add = (a: number | undefined, b: number | undefined) =>
  b === undefined ? a : (a ?? 0) + b;

/** Totals per agent, in the order agents first took a turn. */
export function instanceMetrics(turns: ThreadTurnMetrics[]): InstanceMetrics[] {
  const byAgent = new Map<string, InstanceMetrics>();
  for (const t of turns) {
    const s = byAgent.get(t.agent) ?? {
      agent: t.agent,
      turns: 0,
      measured: 0,
      inputTokens: 0,
      cachedTokens: 0,
      outputTokens: 0,
      durationMs: 0,
    };
    s.turns += 1;
    s.lastAt = t.at;
    const m = t.metrics;
    if (m) {
      s.measured += 1;
      s.inputTokens += m.inputTokens;
      s.cachedTokens += m.cachedTokens;
      s.outputTokens += m.outputTokens;
      s.durationMs += m.durationMs;
      const cost = add(s.costUsd, m.costUsd);
      if (cost !== undefined) s.costUsd = cost;
      const cpu = add(s.cpuSeconds, m.cpuSeconds);
      if (cpu !== undefined) s.cpuSeconds = cpu;
      if (m.peakRssBytes !== undefined) {
        s.peakRssBytes = Math.max(s.peakRssBytes ?? 0, m.peakRssBytes);
      }
      s.last = m;
    }
    byAgent.set(t.agent, s);
  }
  return [...byAgent.values()];
}
