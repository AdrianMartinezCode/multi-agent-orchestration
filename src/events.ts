import type { TurnMetrics } from "./core/domain/metrics.ts";
import type {
  AgentId,
  Envelope,
  GateResult,
  ToolCall,
} from "./core/domain/types.ts";
import type { TurnStatus } from "./ports/runner.ts";
import type { Approval } from "./ports/store/approval.ts";
import type { Question } from "./ports/store/question.ts";

/**
 * What the loop is doing right now. Not stored: the store keeps the durable record
 * (messages, audit, turns); these add the in-between steps a live page shows.
 */
export type LiveEventBody =
  /** A message became durable: posted by the human or committed by a turn. */
  | { type: "message_queued"; message: Envelope }
  | { type: "turn_started"; agent: AgentId; message: Envelope }
  | {
      type: "model_call";
      agent: AgentId;
      /** The message the turn is about: one agent may run turns in parallel (ADR 0050). */
      messageId: string;
      round: number;
      /** Set for a subagent's reply (ADR 0048). */
      parent?: string;
    }
  | {
      type: "tool_result";
      agent: AgentId;
      /** The message the turn is about (ADR 0050). */
      messageId: string;
      call: ToolCall;
      result: string;
      /** Absent for malformed calls, which never reach the gate. */
      decision?: GateResult;
      /** Set for a subagent's tool call (ADR 0048). */
      parent?: string;
    }
  /** What a running turn has used so far, at most once a second (ADR 0053). */
  | {
      type: "turn_metrics";
      agent: AgentId;
      messageId: string;
      metrics: TurnMetrics;
    }
  /** The human stopped a thread: these messages will not run (ADR 0058). */
  | { type: "thread_cancelled"; thread: string; messageIds: string[] }
  /** An agent's question to the human is pending (ADR 0055). */
  | { type: "question_asked"; question: Question }
  | { type: "question_answered"; question: Question }
  /** A rule asked and a new approval request is pending (ADR 0037). */
  | { type: "approval_requested"; approval: Approval }
  | { type: "approval_decided"; approval: Approval }
  | {
      type: "turn_finished";
      agent: AgentId;
      messageId: string;
      status: TurnStatus;
      output?: string;
      error?: string;
    };

export type LiveEvent = LiveEventBody & { at: string };

/** `waiting`: the agent has a pending approval, the architecture's "needs you". */
export type AgentState = "idle" | "thinking" | "waiting" | "error";

/**
 * The state to show: a running turn wins, then a pending approval. Derived,
 * not tracked from events, because the asking turn ends (and goes idle)
 * after its approval_requested event.
 */
export function shownState(state: AgentState, pending: number): AgentState {
  if (state === "thinking") return state;
  return pending > 0 ? "waiting" : state;
}

/** One agent's live state: how its last turn ended, and how many run now. */
export type AgentRun = { last: "idle" | "error"; running: number };

/**
 * An agent's run state after an event, from the one before (ADR 0050): a
 * turn start adds one running, a finish removes one and records how it
 * ended. Null if the event does not concern turns.
 */
export function stateAfter(
  e: LiveEvent,
  before: AgentRun = { last: "idle", running: 0 },
): { agent: AgentId; run: AgentRun } | null {
  if (e.type === "turn_started") {
    return { agent: e.agent, run: { ...before, running: before.running + 1 } };
  }
  if (e.type === "turn_finished") {
    return {
      agent: e.agent,
      run: {
        // A cancel is the human's choice, not an error (ADR 0058).
        last:
          e.status === "done" || e.status === "cancelled" ? "idle" : "error",
        running: Math.max(0, before.running - 1),
      },
    };
  }
  return null;
}

/** A running turn as the server sees it from events, with its latest metrics (ADR 0053). */
export type LiveTurn = {
  messageId: string;
  agent: AgentId;
  thread: string;
  metrics?: TurnMetrics;
};

/** Keeps the running turns and their latest metrics; a finished turn is dropped. */
export function trackLiveTurns(
  turns: Map<string, LiveTurn>,
  e: LiveEvent,
): void {
  if (e.type === "turn_started") {
    turns.set(e.message.id, {
      messageId: e.message.id,
      agent: e.agent,
      thread: e.message.thread,
    });
  } else if (e.type === "turn_metrics") {
    const t = turns.get(e.messageId);
    if (t) t.metrics = e.metrics;
  } else if (e.type === "turn_finished") {
    turns.delete(e.messageId);
  }
}

/** The state an agent shows from its run: thinking while any turn runs. */
export const runState = (r: AgentRun | undefined): AgentState =>
  !r ? "idle" : r.running > 0 ? "thinking" : r.last;

type Listener = (e: LiveEvent) => void;

/** In-process fan-out of live events. A throwing listener never breaks the emitter. */
export class EventBus {
  private readonly listeners = new Set<Listener>();

  emit(body: LiveEventBody): void {
    const event = { ...body, at: new Date().toISOString() } as LiveEvent;
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // A broken subscriber (e.g. a closed SSE stream) must not fail a turn.
      }
    }
  }

  /** Returns the unsubscribe function. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get size(): number {
    return this.listeners.size;
  }
}
