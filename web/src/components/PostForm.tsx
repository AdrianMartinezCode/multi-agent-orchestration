import { useState } from "react";
import type { UiState } from "../model.ts";
import { pickTarget, recipientOptions, targetName } from "../teams.ts";
import { lastRecipient } from "../thread.ts";
import { Composer } from "./Composer.tsx";
import { RecipientSelect } from "./RecipientSelect.tsx";

type Props = {
  state: UiState;
  error: string;
  onPost: (to: string, body: string) => Promise<void>;
  onError: (e: unknown) => void;
};

/** Posts as the human to the selected thread, or to a new one. */
export function PostForm({ state, error, onPost, onError }: Props) {
  const [to, setTo] = useState("");
  const options = recipientOptions(state.agents, state.teams);
  // The human's choice, else whom they last wrote to here, else the first agent.
  const target = pickTarget(to, lastRecipient(state, state.selected), options);
  const name = targetName(target, state.teams);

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
        <RecipientSelect
          label="To"
          className="to"
          options={options}
          value={target}
          onChange={setTo}
        />
        <Composer
          onSend={send}
          label={`message to ${name}`}
          placeholder={`Message ${name}…`}
        />
      </div>
      <p className="keys">Enter to send · Shift+Enter for a new line</p>
    </div>
  );
}
