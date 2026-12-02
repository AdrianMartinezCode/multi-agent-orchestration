import { useState } from "react";
import type { UiState } from "../model.ts";
import { lastRecipient } from "../thread.ts";
import { Composer } from "./Composer.tsx";

type Props = {
  state: UiState;
  error: string;
  onPost: (to: string, body: string) => Promise<void>;
  onError: (e: unknown) => void;
};

/** Posts as the human to the selected thread, or to a new one. */
export function PostForm({ state, error, onPost, onError }: Props) {
  const agents = state.agents.filter((a) => !a.error);
  const [to, setTo] = useState("");
  // The human's choice, else whom they last wrote to here, else the first agent.
  const fallback = lastRecipient(state, state.selected);
  const target =
    (agents.some((a) => a.id === to) && to) ||
    (agents.some((a) => a.id === fallback) && fallback) ||
    agents[0]?.id ||
    "";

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
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="post-row">
        <label className="to">
          <span>To</span>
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
          label={`message to ${target}`}
          placeholder={`Message ${target}…`}
        />
      </div>
      <p className="keys">Enter to send · Shift+Enter for a new line</p>
    </div>
  );
}
