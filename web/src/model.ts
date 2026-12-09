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

function withRows(state: UiState, added: Row[]): UiState {
  const threadOf = { ...state.threadOf };
  for (const row of added) {
    if (row.type === "message") threadOf[row.message.id] = row.message.thread;
  }
  return { ...state, rows: [...state.rows, ...added], threadOf };
}

function withAgentState(
  state: UiState,
  agent: string,
  s: AgentCard["state"],
): UiState {
  return {
    ...state,
    agents: state.agents.map((a) => (a.id === agent ? { ...a, state: s } : a)),
  };
}

/** Native tools keep their names; Claude Code tools are audited as `tool:<name>`. */
const NATIVE_TOOLS = new Set(["send_message", "remember", "ask_human"]);
/** Allowed bus actions the transcript still shows. */
const SHOWN_WHEN_ALLOWED = new Set(["remember", "ask_human"]);

function onEvent(state: UiState, e: LiveEvent): UiState {
  switch (e.type) {
    case "message_queued": {
      const next = withRows(state, [
        {
          type: "message",
          at: e.message.createdAt,
          message: { ...e.message, status: "queued", attempts: 0 },
        },
      ]);
      const adopt = state.selected === null && e.message.from === "human";
      return adopt ? { ...next, selected: e.message.thread } : next;
    }
    case "turn_started":
      return withAgentState(
        {
          ...state,
          thinking: { ...state.thinking, [e.message.id]: e.message },
        },
        e.agent,
        "thinking",
      );
    case "tool_result": {
      const trigger = state.thinking[e.messageId];
      const d = e.decision;
      const name = e.call.name;
      const native = NATIVE_TOOLS.has(name);
      // What the store would audit: every Claude tool call, denials, and notes.
      if (
        !trigger ||
        !d ||
        (d.decision === "allow" && !SHOWN_WHEN_ALLOWED.has(name) && native)
      ) {
        return state;
      }
      return withRows(state, [
        {
          type: "audit",
          at: e.at,
          entry: {
            agent: e.agent,
            action: native ? name : `tool:${name}`,
            args: e.call.args,
            decision: d.decision,
            rule: d.rule,
            messageId: trigger.id,
          },
        },
      ]);
    }
    case "turn_metrics":
      return {
        ...state,
        metrics: {
          ...state.metrics,
          [e.messageId]: { agent: e.agent, metrics: e.metrics },
        },
      };
    case "turn_finished": {
      const { [e.messageId]: _, ...thinking } = state.thinking;
      const { [e.messageId]: last, ...metrics } = state.metrics;
      const stillRunning = Object.values(thinking).some(
        (m) => m.to === e.agent,
      );
      const added: Row[] = [];
      // A done turn always leaves a row, so the chat never ends on nothing.
      if (e.output?.trim() || e.status === "done") {
        added.push({
          type: "turn",
          at: e.at,
          turn: {
            agent: e.agent,
            messageId: e.messageId,
            outputText: e.output ?? "",
            toolCalls: [],
            // The answering model, until the log is fetched again (ADR 0062).
            ...(last?.metrics && { metrics: last.metrics }),
          },
        });
      }
      if (e.status !== "done") {
        added.push({
          type: "failure",
          at: e.at,
          agent: e.agent,
          messageId: e.messageId,
          status: e.status,
          ...(e.error !== undefined && { error: e.error }),
        });
      }
      // A retry that ends done with nothing to say leaves no turn row; drop
      // the message's released rows so the agent does not stay "retrying".
      const settled =
        e.status === "done"
          ? state.rows.filter(
              (r) =>
                !(
                  r.type === "failure" &&
                  r.status === "released" &&
                  r.messageId === e.messageId
                ),
            )
          : state.rows;
      return withAgentState(
        withRows({ ...state, rows: settled, thinking, metrics }, added),
        e.agent,
        stillRunning
          ? "thinking"
          : e.status === "done" || e.status === "cancelled"
            ? "idle"
            : "error",
      );
    }
    case "approval_requested":
      return state.approvals.some((a) => a.id === e.approval.id)
        ? state
        : { ...state, approvals: [...state.approvals, e.approval] };
    case "approval_decided":
      return {
        ...state,
        approvals: state.approvals.filter((a) => a.id !== e.approval.id),
      };
    case "question_asked":
      return state.questions.some((q) => q.id === e.question.id)
        ? state
        : { ...state, questions: [...state.questions, e.question] };
    case "question_answered":
      return {
        ...state,
        questions: state.questions.filter((q) => q.id !== e.question.id),
      };
    default:
      return state; // model_call: nothing new to draw
  }
}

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
