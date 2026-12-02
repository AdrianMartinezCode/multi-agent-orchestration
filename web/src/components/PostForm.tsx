import { useState } from "react";
import type { UiState } from "../model.ts";
import { Composer } from "./Composer.tsx";

type Props = {
  state: UiState;
  error: string;
  onPost: (to: string, body: string) => Promise<void>;
  onError: (e: unknown) => void;
  /** Shown while the selected thread has work queued or running (ADR 0058). */
  onStop?: () => void;
};

/** Posts as the human to the selected thread, or to a new one. */
export function PostForm({ state, error, onPost, onError, onStop }: Props) {
  const agents = state.agents.filter((a) => !a.error);
  const [to, setTo] = useState("");
  const target = to || agents[0]?.id || "";

  const send = async (body: string) => {
    if (!target) throw new Error("no agent to send to");
    try {
      await onPost(target, body);
    } catch (e) {
      onError(e);
      throw e;
    }
  };

  return (
    <div className="post">
      <label>
        to
        <select value={target} onChange={(e) => setTo(e.target.value)}>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.id}
            </option>
          ))}
        </select>
      </label>
      <Composer
        onSend={send}
        placeholder="Write a haiku about message queues (Enter sends, Shift+Enter adds a line)"
      />
      <div className="where">
        <span>
          {state.selected === null
            ? "posting to a new thread"
            : `posting to thread ${state.selected}`}
        </span>
        <span className="error">{error}</span>
        {onStop && (
          <button
            type="button"
            className="stop"
            title="Cancel every queued or running message in this thread"
            onClick={onStop}
          >
            Stop
          </button>
        )}
      </div>
    </div>
  );
}
