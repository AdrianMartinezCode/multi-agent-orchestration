import { onEvent, withRows } from "./live-events.ts";
import type { PluginsLoad } from "./plugins.ts";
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
  /** Outside project plugins, from `/api/plugins` (ADR 0154); loading until it answers. */
  plugins: PluginsLoad;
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
  /** The stored log has been read: before that, no rows is "loading", not "empty". */
  loaded: boolean;
};

export const initialState: UiState = {
  agents: [],
  teams: [],
  plugins: { status: "loading" },
  rows: [],
  threadOf: {},
  thinking: {},
  metrics: {},
  approvals: [],
  questions: [],
  tasks: [],
  selected: null,
  loaded: false,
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
  // The pieces of "loaded", each applied when its own request returns.
  // `since` is `thinking` as a reload found it, to drop the turns that ended
  // unseen.
  | { type: "agents"; agents: AgentCard[]; since?: UiState["thinking"] }
  | { type: "teams"; teams: TeamView[] }
  | { type: "plugins"; plugins: PluginsLoad }
  | { type: "pending"; approvals: Approval[]; questions: Question[] }
  | { type: "log"; rows: LogRow[] }
  | { type: "tasks"; tasks: Task[] }
  | { type: "event"; event: LiveEvent }
  | { type: "select"; thread: string | null }
  | { type: "decided"; id: string }
  | { type: "answered"; id: string };

export function reducer(state: UiState, action: Action): UiState {
  switch (action.type) {
    case "loaded": {
      const parts: Action[] = [
        { type: "agents", agents: action.agents },
        { type: "teams", teams: action.teams },
        {
          type: "pending",
          approvals: action.approvals,
          questions: action.questions,
        },
        { type: "log", rows: action.rows },
      ];
      return parts.reduce(reducer, state);
    }
    case "log": {
      // A turn whose end was missed (a closed stream) must not stay "thinking".
      const ended = new Set(
        action.rows.flatMap((r) =>
          r.type === "message" &&
          (r.message.status === "done" || r.message.status === "failed")
            ? [r.message.id]
            : [],
        ),
      );
      const thinking = Object.fromEntries(
        Object.entries(state.thinking).filter(([id]) => !ended.has(id)),
      );
      const next = withRows(
        { ...state, rows: [], threadOf: {}, loaded: true, thinking },
        action.rows,
      );
      return next.selected === null
        ? { ...next, selected: threads(next)[0]?.id ?? null }
        : next;
    }
    case "teams":
      return { ...state, teams: action.teams };
    case "plugins":
      return { ...state, plugins: action.plugins };
    case "pending":
      return {
        ...state,
        approvals: action.approvals,
        questions: action.questions,
      };
    case "agents": {
      const { agents, since } = action;
      if (!since) return { ...state, agents };
      // An entry newer than the reload may be newer than this answer: it stays.
      const busy = new Set(agents.filter((a) => a.running).map((a) => a.id));
      const thinking = Object.fromEntries(
        Object.entries(state.thinking).filter(
          ([id, m]) => since[id] !== m || busy.has(m.to),
        ),
      );
      return { ...state, agents, thinking };
    }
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
