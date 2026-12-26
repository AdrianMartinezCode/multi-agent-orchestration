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
  /** The subconversation in focus; null writes in the main thread. */
  pair: Pair | null;
  /** Resolves to the thread the message joined. */
  onPost: (to: string, body: string) => Promise<unknown>;
  onError: (e: unknown) => void;
};

/** The one message box: it names the conversation a message joins (ADR 0111). */
export function PostForm({ state, pair, onPost, onError }: Props) {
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

  const draft = (thread: string) =>
    `post:${thread}${pair ? `/${pair.a}/${pair.b}` : ""}`;

  const send = async (body: string) => {
    if (!target) throw new Error("no agent to send to");
    try {
      const thread = await onPost(target, body);
      // The first message opens its thread: what was typed meanwhile goes along.
      return state.selected === null && typeof thread === "string"
        ? draft(thread)
        : undefined;
    } catch (e) {
      onError(e);
      throw e;
    }
  };

  return (
    <div className="post">
      <div className="post-row">
        <RecipientSelect
          label={`Writing in ${where} to`}
          className="to"
          options={options}
          value={target}
          onChange={setTo}
        />
        <Composer
          draftKey={draft(state.selected ?? "new")}
          onSend={send}
          label={`message to ${name} in ${where}`}
          placeholder={`Message ${name}…`}
        />
      </div>
      <p className="keys">Enter to send · Shift+Enter for a new line</p>
    </div>
  );
}
