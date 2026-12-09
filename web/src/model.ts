import { onEvent, withRows } from "./live-events.ts";
import { threads } from "./selectors.ts";
import type {
  AgentCard,
  Approval,
  Envelope,
  LiveEvent,
  LogRow,
  Question,
  Task,
  TeamView,
  TurnMetrics,
} from "./wire.ts";

/** A failed or released turn, known only from live events. */
export type FailureRow = {
  type: "failure";
  at: string;
  agent: string;
  messageId: string;
  status: string;
  error?: string;
  /** Set when released turns are folded into one retry line (retries.ts). */
  attempt?: number;
  of?: number;
};

export type Row = LogRow | FailureRow;

export type UiState = {
  agents: AgentCard[];
  /** Teams, read on load and on reconnect only (ADR 0096). */
  teams: TeamView[];
  /** Store log rows plus rows built from live events, oldest first. */
  rows: Row[];
  /** Message id → thread, for rows that only carry a message id. */
  threadOf: Record<string, string>;
  /** Message id → the message of a running turn; one agent may run several (ADR 0050). */
  thinking: Record<string, Envelope>;
  /** Message id → a running turn's latest metrics, from `turn_metrics` (ADR 0053). */
  metrics: Record<string, { agent: string; metrics: TurnMetrics }>;
  /** Pending approval requests, oldest first. */
  approvals: Approval[];
  /** Pending questions from agents, oldest first (ADR 0055). */
  questions: Question[];
  /** Tasks waiting for input, from `/api/tasks` (ADR 0111). */
  tasks: Task[];
  /** Thread shown, or null for "new thread". */
  selected: string | null;
};

export const initialState: UiState = {
  agents: [],
  teams: [],
  rows: [],
  threadOf: {},
  thinking: {},
  metrics: {},
  approvals: [],
  questions: [],
  tasks: [],
  selected: null,
};

export type Action =
  | {
      type: "loaded";
      agents: AgentCard[];
      teams: TeamView[];
      rows: LogRow[];
      approvals: Approval[];
      questions: Question[];
    }
  | { type: "agents"; agents: AgentCard[] }
  | { type: "tasks"; tasks: Task[] }
  | { type: "event"; event: LiveEvent }
  | { type: "select"; thread: string | null }
  | { type: "decided"; id: string }
  | { type: "answered"; id: string };

export function reducer(state: UiState, action: Action): UiState {
  switch (action.type) {
    case "loaded": {
      const next = withRows(
        {
          ...state,
          agents: action.agents,
          teams: action.teams,
          approvals: action.approvals,
          questions: action.questions,
          rows: [],
          threadOf: {},
        },
        action.rows,
      );
      return next.selected === null
        ? { ...next, selected: threads(next)[0]?.id ?? null }
        : next;
    }
    case "agents":
      return { ...state, agents: action.agents };
    case "tasks":
      return { ...state, tasks: action.tasks };
    case "event":
      return onEvent(state, action.event);
    case "select":
      return { ...state, selected: action.thread };
    case "decided":
      return {
        ...state,
        approvals: state.approvals.filter((a) => a.id !== action.id),
      };
    case "answered":
      return {
        ...state,
        questions: state.questions.filter((q) => q.id !== action.id),
      };
  }
}

// Selectors live in selectors.ts; they are re-exported so callers import one module.
export * from "./selectors.ts";
