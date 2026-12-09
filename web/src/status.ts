// The one map from a state word to what the page shows (ADR 0111): thread
// badge, roster dot, Flow row and task state all read it, so panes agree.

export type Tone = "ok" | "warn" | "bad" | "accent" | "neutral";
export type Status = { label: string; tone: Tone; icon: string };

const BAD: Status = { label: "failed", tone: "bad", icon: "✕" };
const CANCELLED: Status = { label: "cancelled", tone: "neutral", icon: "■" };
const RETRYING: Status = { label: "retrying", tone: "warn", icon: "↻" };
const NEEDS_YOU: Status = { label: "needs you", tone: "accent", icon: "?" };
const WORKING = (label: string): Status => ({
  label,
  tone: "warn",
  icon: "●",
});
const DONE = (label: string): Status => ({ label, tone: "ok", icon: "✓" });

const STATES: Record<string, Status> = {
  failed: BAD,
  // The server's agent state says "error"; the page says "failed" everywhere.
  error: BAD,
  broken: { ...BAD, label: "broken" },
  cancelled: CANCELLED,
  canceled: CANCELLED,
  released: RETRYING,
  retrying: RETRYING,
  waiting: NEEDS_YOU,
  "input-required": NEEDS_YOU,
  done: DONE("done"),
  completed: DONE("completed"),
  running: WORKING("thinking"),
  thinking: WORKING("thinking"),
  working: WORKING("working"),
  submitted: { label: "submitted", tone: "neutral", icon: "○" },
  idle: { label: "idle", tone: "neutral", icon: "○" },
};

/** Label, tone and icon for any thread, agent, task or run state. */
export const statusOf = (state: string): Status =>
  STATES[state] ?? { label: state, tone: "neutral", icon: "○" };
