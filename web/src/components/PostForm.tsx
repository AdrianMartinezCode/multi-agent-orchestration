import { useState } from "react";
import { isOutside, type Pair } from "../chat.ts";
import type { UiState } from "../model.ts";
import {
  pickTarget,
  type RecipientOptions,
  recipientOptions,
  targetName,
} from "../teams.ts";
import { lastRecipient } from "../thread.ts";
import { Composer } from "./Composer.tsx";
import { RecipientSelect } from "./RecipientSelect.tsx";

type Props = {
  state: UiState;
  error: string;
  /** The subconversation in focus; null writes in the main thread. */
  pair: Pair | null;
  onPost: (to: string, body: string) => Promise<void>;
  onError: (e: unknown) => void;
};

/** The one message box: it names the conversation a message joins (ADR 0108). */
export function PostForm({ state, error, pair, onPost, onError }: Props) {
  const [to, setTo] = useState("");
  const inPair = pair ? [pair.a, pair.b].filter((id) => !isOutside(id)) : null;
  const options: RecipientOptions = inPair
    ? {
        teams: [],
        groups: [
          {
            label: "",
            options: inPair.map((id) => ({ value: id, label: id })),
          },
        ],
      }
    : recipientOptions(state.agents, state.teams);
  // The human's choice, else whom they last wrote to here, else the first agent.
  const target = inPair
    ? inPair.includes(to)
      ? to
      : (inPair[0] ?? "")
    : pickTarget(to, lastRecipient(state, state.selected), options);
  const name = targetName(target, state.teams);
  const where = pair ? `${pair.a} ↔ ${pair.b}` : "main thread";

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
          label={`Writing in ${where} to`}
          className="to"
          options={options}
          value={target}
          onChange={setTo}
        />
        <Composer
          onSend={send}
          label={`message to ${name} in ${where}`}
          placeholder={`Message ${name}…`}
        />
      </div>
      <p className="keys">Enter to send · Shift+Enter for a new line</p>
    </div>
  );
}
