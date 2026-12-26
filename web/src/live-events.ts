import type { FailureRow, Row, UiState } from "./model.ts";
import { MAX_ATTEMPTS } from "./retries.ts";
import type { AgentCard, LiveEvent } from "./wire.ts";

// How one live event changes the page's state (the reducer's "event" action).

/** Adds rows, and the thread of each message so rows with only an id find theirs. */
export function withRows(state: UiState, added: Row[]): UiState {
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

type Finished = Extract<LiveEvent, { type: "turn_finished" }>;

/**
 * A release that used the message's last attempt: the message fails for good,
 * with every attempt's error, and its live "retrying" rows go. Null otherwise.
 */
function exhausted(state: UiState, e: Finished): UiState | null {
  if (e.status !== "released") return null;
  const at = state.rows.findIndex(
    (r) => r.type === "message" && r.message.id === e.messageId,
  );
  const row = state.rows[at];
  if (row?.type !== "message" || row.message.status !== "queued") return null;
  const live = state.rows.filter(
    (r): r is FailureRow =>
      r.type === "failure" &&
      r.status === "released" &&
      r.messageId === e.messageId,
  );
  const errors = [
    ...(row.message.attemptErrors ?? []),
    ...live.map((r) => r.error ?? "released"),
    e.error ?? "released",
  ];
  if (errors.length < MAX_ATTEMPTS) return null;
  const rows = state.rows.filter((r) => !live.includes(r as FailureRow));
  rows[rows.indexOf(row)] = {
    ...row,
    message: {
      ...row.message,
      status: "failed",
      attempts: errors.length,
      lastError: e.error ?? "released",
      attemptErrors: errors,
    },
  };
  return { ...state, rows };
}

/** Native tools keep their names; Claude Code tools are audited as `tool:<name>`. */
const NATIVE_TOOLS = new Set(["send_message", "remember", "ask_human"]);
/** Allowed bus actions the transcript still shows. */
const SHOWN_WHEN_ALLOWED = new Set(["remember", "ask_human"]);

export function onEvent(state: UiState, e: LiveEvent): UiState {
  switch (e.type) {
    case "message_queued": {
      // A thread read may have brought the message before its event.
      const read = state.rows.some(
        (r) => r.type === "message" && r.message.id === e.message.id,
      );
      const next = read
        ? state
        : withRows(state, [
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
            // As the store will have it, so a thread read pairs the two.
            ...(e.audit ?? {
              action: native ? name : `tool:${name}`,
              args: e.call.args,
            }),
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
      const failedFor = exhausted(state, e);
      if (failedFor) {
        // The store fails the message on the next claim and emits nothing, so
        // the page does it: the state is what a reload would show.
        return withAgentState(
          { ...failedFor, thinking, metrics },
          e.agent,
          stillRunning ? "thinking" : "error",
        );
      }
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
    case "question_proposed":
      return {
        ...state,
        questions: state.questions.some((q) => q.id === e.question.id)
          ? state.questions.map((q) =>
              q.id === e.question.id ? e.question : q,
            )
          : [...state.questions, e.question],
      };
    case "question_answered":
      return {
        ...state,
        questions: state.questions.filter((q) => q.id !== e.question.id),
      };
    default:
      return state; // model_call: nothing new to draw
  }
}
