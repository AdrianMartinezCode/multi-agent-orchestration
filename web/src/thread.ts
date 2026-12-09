import { isOutside } from "./chat.ts";
import type { UiState } from "./model.ts";
import type { StoredMessage, ThreadSummary } from "./wire.ts";

// What the rail and the thread header say about a thread (ADR 0060).

const messagesOf = (state: UiState, thread: string): StoredMessage[] =>
  state.rows.flatMap((r) =>
    r.type === "message" && r.message.thread === thread ? [r.message] : [],
  );

/** Agents with messages in the thread, in order of first appearance. */
export function participants(state: UiState, thread: string): string[] {
  const seen = new Set<string>();
  for (const m of messagesOf(state, thread)) {
    for (const id of [m.from, m.to]) if (!isOutside(id)) seen.add(id);
  }
  return [...seen];
}

/** Whom the human last wrote to in the thread, `team:<id>` for a team: the composer's default. */
export function lastRecipient(
  state: UiState,
  thread: string | null,
): string | undefined {
  if (thread === null) return undefined;
  const last = messagesOf(state, thread)
    .filter((m) => m.from === "human")
    .at(-1);
  return last?.team ? `team:${last.team}` : last?.to;
}

export type ThreadMarks = {
  running: boolean;
  /** A turn was released and the message waits to go again. */
  retrying: boolean;
  needsYou: number;
  /** The last message failed, or was cancelled by the human (ADR 0058). */
  failed: false | "failed" | "cancelled";
};

/** Markers for a thread in the rail: running, waiting for the human, last turn failed. */
export function threadMarks(
  state: UiState,
  t: Pick<ThreadSummary, "id" | "active">,
): ThreadMarks {
  const mine = (x: { thread: string }) => x.thread === t.id;
  const running =
    t.active > 0 ||
    Object.values(state.thinking).some((m) => m.thread === t.id);
  const last = messagesOf(state, t.id).at(-1);
  // The latest live word per message decides; after a reload the stored
  // message says it: queued again after at least one attempt.
  const live = new Map<string, string>();
  for (const r of state.rows) {
    if (r.type === "failure" && state.threadOf[r.messageId] === t.id) {
      live.set(r.messageId, r.status);
    }
  }
  const retrying =
    !running &&
    ([...live.values()].some((s) => s === "released") ||
      (live.size === 0 && last?.status === "queued" && last.attempts > 0));
  return {
    running,
    retrying,
    needsYou:
      state.questions.filter(mine).length + state.approvals.filter(mine).length,
    failed:
      running || last?.status !== "failed"
        ? false
        : last.lastError === CANCELLED
          ? "cancelled"
          : "failed",
  };
}

/** A title without markdown marks: `**a** \`b\`` reads "a b". */
export const plainTitle = (text: string) =>
  text
    .replace(/[*`~]+/g, "")
    // Underscores inside a word (`t_42`, `snake_case`) are text, not emphasis.
    .replace(/(^|\W)_+|_+(?=\W|$)/g, "$1")
    .replace(/^#+\s*/, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .trim();

/** When an agent last had a message, and its threads, most recent first. */
export function agentActivity(
  state: UiState,
  agent: string,
): { last?: string; threads: string[] } {
  const lastBy = new Map<string, string>();
  for (const r of state.rows) {
    if (r.type !== "message") continue;
    const m = r.message;
    if (m.from === agent || m.to === agent) lastBy.set(m.thread, r.at);
  }
  const threads = [...lastBy.entries()].sort((a, b) => (a[1] < b[1] ? 1 : -1));
  const last = threads[0]?.[1];
  return { ...(last && { last }), threads: threads.map(([t]) => t) };
}

export { ago } from "./format.ts";

/** One of six avatar hues, the same for an agent everywhere. */
export function hue(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 6;
}

/** The reason a cancel stores (ADR 0058). */
const CANCELLED = "cancelled by the human";

/** Why a turn stopped, in the human's words: a cancel reads "cancelled by you". */
export const failureText = (error: string | undefined, status = "failed") =>
  error === CANCELLED || status === "cancelled"
    ? "cancelled by you"
    : (error ?? status);
