import type { Row, UiState } from "./model.ts";
import { failureText } from "./thread.ts";
import type {
  AgentCard,
  Approval,
  LiveEvent,
  Question,
  Task,
  TurnMetrics,
} from "./wire.ts";

/** Whether an event changes what `/api/agents` reports (queued counts, pending). */
export const refreshesAgents = (e: LiveEvent) =>
  e.type !== "model_call" && e.type !== "turn_metrics";

export function rowThread(state: UiState, row: Row): string | undefined {
  if (row.type === "message") return row.message.thread;
  if (row.type === "audit") {
    return row.entry.messageId
      ? state.threadOf[row.entry.messageId]
      : undefined;
  }
  return state.threadOf[
    row.type === "turn" ? row.turn.messageId : row.messageId
  ];
}

export type ThreadSummary = { id: string; first: string; last: string };

/** Threads that have messages, most recently active first. */
export function threads(state: UiState): ThreadSummary[] {
  const byId = new Map<string, ThreadSummary>();
  for (const row of state.rows) {
    if (row.type !== "message") continue;
    const m = row.message;
    const t = byId.get(m.thread) ?? {
      id: m.thread,
      first: m.body,
      last: row.at,
    };
    t.last = row.at;
    byId.set(m.thread, t);
  }
  return [...byId.values()].sort((a, b) => (a.last < b.last ? 1 : -1));
}

/** What waits for the human: questions, approvals and tasks asking them (ADR 0111). */
export type NeedsYou = {
  questions: Question[];
  approvals: Approval[];
  tasks: Task[];
  count: number;
};

export function needsYou(state: UiState): NeedsYou {
  const tasks = state.tasks.filter(
    (t) => t.state === "input-required" && t.requestedBy === "human",
  );
  return {
    questions: state.questions,
    approvals: state.approvals,
    tasks,
    count: state.questions.length + state.approvals.length + tasks.length,
  };
}

/** A running turn wins, then a pending approval or question (the server derives it the same way). */
export function shownState(
  state: UiState,
  agent: AgentCard,
  thread?: string,
): AgentCard["state"] {
  if (agent.state === "thinking") {
    if (thread === undefined) return "thinking";
    // Which thread runs is known from live events only; without them, say thinking.
    const live = Object.values(state.thinking).filter((m) => m.to === agent.id);
    if (live.length === 0 || live.some((m) => m.thread === thread)) {
      return "thinking";
    }
  }
  const waits = (x: { agent: string; thread: string }) =>
    x.agent === agent.id && (thread === undefined || x.thread === thread);
  if (state.approvals.some(waits) || state.questions.some(waits)) {
    return "waiting";
  }
  if (thread !== undefined) return "idle";
  return agent.state === "waiting" ? "idle" : agent.state;
}

/**
 * The state word every pane shows for an agent (a key of status.ts): the
 * roster dot, the Flow row and the card agree. A turn released to run again
 * reads "retrying", a turn the human stopped "cancelled", never red "error".
 * With a `thread`, only that thread counts: the Flow row shows what the agent
 * did there, not its state elsewhere.
 */
export function agentState(
  state: UiState,
  agent: AgentCard,
  thread?: string,
): string {
  if (agent.error) return "broken";
  const shown = shownState(state, agent, thread);
  if (shown === "thinking" || shown === "waiting") return shown;
  // In a thread, a failure there is the only way to read "error".
  const failed = thread === undefined ? shown : "error";
  // The latest thing that happened to this agent's turns decides.
  for (let i = state.rows.length - 1; i >= 0; i--) {
    const row = state.rows[i];
    if (!row || (thread !== undefined && rowThread(state, row) !== thread)) {
      continue;
    }
    if (row.type === "failure" && row.agent === agent.id) {
      if (row.status === "released") return "retrying";
      return row.status === "cancelled" ||
        failureText(row.error, row.status) === "cancelled by you"
        ? "cancelled"
        : failed;
    }
    if (row.type === "turn" && row.turn.agent === agent.id) return shown;
    if (
      row.type === "message" &&
      row.message.to === agent.id &&
      row.message.status === "failed"
    ) {
      return failureText(row.message.lastError) === "cancelled by you"
        ? "cancelled"
        : failed;
    }
  }
  return shown;
}

/** How many turns of `agent` run now: live from events, else what the server said. */
export function runningTurns(state: UiState, agent: AgentCard): number {
  const live = Object.values(state.thinking).filter((m) => m.to === agent.id);
  return live.length || (agent.state === "thinking" ? (agent.running ?? 1) : 0);
}

/** A running turn of an agent with its latest metrics, as the page knows it. */
export type LiveUse = {
  messageId: string;
  thread?: string;
  metrics: TurnMetrics;
};

/** The running turns of `agent` that reported metrics, oldest first. */
export function liveUse(state: UiState, agent: string): LiveUse[] {
  return Object.entries(state.metrics)
    .filter(([, m]) => m.agent === agent)
    .map(([messageId, m]) => {
      const thread =
        state.thinking[messageId]?.thread ?? state.threadOf[messageId];
      return { messageId, metrics: m.metrics, ...(thread && { thread }) };
    });
}

/** Running turns in `thread` that reported metrics, with their agent (ADR 0057). */
export function liveInThread(
  state: UiState,
  thread: string,
): (LiveUse & { agent: string })[] {
  return Object.entries(state.metrics).flatMap(([messageId, m]) => {
    const t = state.thinking[messageId]?.thread ?? state.threadOf[messageId];
    return t === thread
      ? [{ agent: m.agent, messageId, thread, metrics: m.metrics }]
      : [];
  });
}
