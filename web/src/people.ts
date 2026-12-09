import { agentState, type UiState } from "./model.ts";
import { participants } from "./thread.ts";
import type { InstanceMetrics, ThreadSummary } from "./wire.ts";

// The People tab: who took part in a thread, how each stands, and what the
// thread has used in all (design step 6). Pure, so the component stays small.

/** The words under a name when the agent needs attention. */
export type PersonNote = { text: string; tone: "warn" | "bad" };

export type Person = {
  id: string;
  name: string;
  /** The team's name; none for an agent in no team. */
  team?: string;
  lead: boolean;
  /** A key of status.ts: what this agent is doing in this thread. */
  state: string;
  turns: number;
  /** Spent by this agent in this thread, once the thread's metrics are loaded. */
  costUsd?: number;
  note?: PersonNote;
};

const CANCELLED = "cancelled by the human";

/**
 * The agents of one thread: those with messages in it, then those running in it
 * with no message yet. An agent the page does not know is left out.
 */
export function threadPeople(
  state: UiState,
  thread: string,
  summary: ThreadSummary | undefined,
  metrics: InstanceMetrics[] | null,
): Person[] {
  const ids = [
    ...new Set([
      ...participants(state, thread),
      ...(summary?.activeAgents ?? []),
    ]),
  ];
  return ids.flatMap((id) => {
    const agent = state.agents.find((a) => a.id === id);
    if (!agent) return [];
    const team =
      state.teams.find((t) => t.id === agent.team) ??
      state.teams.find((t) => t.members.includes(id));
    // What waits for the human wins over a turn that is still open behind it, as
    // it does in the thread row and the header (one word for one situation).
    const waits = (x: { agent: string; thread: string }) =>
      x.agent === id && x.thread === thread;
    const shown =
      state.approvals.some(waits) || state.questions.some(waits)
        ? "waiting"
        : agentState(state, agent, thread);
    const used = metrics?.find((m) => m.agent === id);
    const note: PersonNote | undefined =
      shown === "waiting"
        ? { text: "waiting on you", tone: "warn" }
        : shown === "error" || shown === "failed"
          ? { text: "last turn failed", tone: "bad" }
          : undefined;
    return [
      {
        id,
        name: agent.name ?? id,
        ...(team && { team: team.name }),
        lead: team?.lead === id,
        state: shown,
        turns: used?.turns ?? 0,
        ...(used?.costUsd !== undefined && { costUsd: used.costUsd }),
        ...(note && { note }),
      },
    ];
  });
}

export type ThreadTotal = {
  costUsd?: number;
  budgetUsd?: number;
  turns: number;
  /** Messages of this thread that failed, not counting the human's stops. */
  failed: number;
  tokens: { input: number; cached: number; output: number };
};

/** What the thread has used in all: cost of budget, turns, failures, tokens. */
export function threadTotal(
  state: UiState,
  thread: string,
  summary: ThreadSummary | undefined,
  metrics: InstanceMetrics[] | null,
): ThreadTotal {
  const sum = (pick: (m: InstanceMetrics) => number) =>
    (metrics ?? []).reduce((n, m) => n + pick(m), 0);
  const failed = state.rows.filter(
    (r) =>
      r.type === "message" &&
      r.message.thread === thread &&
      r.message.status === "failed" &&
      r.message.lastError !== CANCELLED,
  ).length;
  return {
    ...(summary?.costUsd !== undefined && { costUsd: summary.costUsd }),
    ...(summary?.budgetUsd !== undefined && { budgetUsd: summary.budgetUsd }),
    turns: sum((m) => m.turns),
    failed,
    tokens: {
      input: sum((m) => m.inputTokens),
      cached: sum((m) => m.cachedTokens),
      output: sum((m) => m.outputTokens),
    },
  };
}
