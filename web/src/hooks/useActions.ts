import type { Dispatch } from "react";
import { api } from "../api.ts";
import type { Action, UiState } from "../model.ts";
import type { StoredMessage, ThreadSummary } from "../wire.ts";

type Deps = {
  state: UiState;
  dispatch: Dispatch<Action>;
  threads: ThreadSummary[];
  setThreads: (t: ThreadSummary[]) => void;
  setError: (e: string) => void;
  showError: (e: unknown) => void;
  reload: () => Promise<void>;
  refreshTasks: () => Promise<void>;
  /** Shows a thread and puts it in the address. */
  select: (thread: string | null) => void;
};

/** What the human does from the page: decide, answer, send, stop (ADR 0037, 0055, 0058). */
export function useActions(d: Deps) {
  const { state, dispatch, showError, setError } = d;
  // Run `fn`; on failure show the error and refetch (it may be settled elsewhere, e.g. the CLI).
  // False says it failed, for a caller that would otherwise drop what was typed.
  const settle = async (fn: () => Promise<void>) => {
    setError("");
    try {
      await fn();
      return true;
    } catch (e) {
      showError(e);
      // A reload that fails too must not replace what the action said.
      d.reload().catch(() => {});
      return false;
    }
  };

  const decide = (id: string, approve: boolean, reason?: string) =>
    settle(async () => {
      await api.decide(id, approve, reason);
      dispatch({ type: "decided", id });
    });

  const answer = (
    id: string,
    a: { choices?: string[]; text?: string; confirm?: string },
  ) =>
    settle(async () => {
      if (a.confirm !== undefined) await api.confirmQuestion(id, a.confirm);
      else await api.answer(id, a);
      dispatch({ type: "answered", id });
    });

  /** Answers a task that waits for input; it leaves Needs you when the reply lands. */
  const answerTask = async (id: string, message: string, asked?: number) => {
    const sent = await settle(async () => {
      await api.replyTask(id, message, asked);
      await d.refreshTasks();
    });
    // The box keeps its text only when this rejects.
    if (!sent) throw new Error("the answer was not sent");
  };

  // Work the Stop button would cancel: queued or running messages (ADR 0058).
  const busy =
    state.selected !== null &&
    ((d.threads.find((t) => t.id === state.selected)?.active ?? 0) > 0 ||
      Object.values(state.thinking).some((m) => m.thread === state.selected));
  const stop = async () => {
    if (state.selected === null) return;
    setError("");
    try {
      await api.cancelThread(state.selected);
      d.setThreads(await api.threads());
    } catch (e) {
      showError(e);
    }
  };

  const post = async (to: string, body: string, thread?: string | null) => {
    setError("");
    const at = thread === undefined ? state.selected : thread;
    const sent = await api.post({
      to,
      body,
      ...(at !== null && { thread: at }),
    });
    d.select(sent.thread);
    return sent.thread;
  };

  /** No retry route exists: send the failed message again, in its thread (ADR 0113). */
  const retry = async (m: StoredMessage) => {
    try {
      await post(m.to, m.body, m.thread);
    } catch (e) {
      showError(e);
    }
  };

  return { decide, answer, answerTask, busy, stop, post, retry };
}
