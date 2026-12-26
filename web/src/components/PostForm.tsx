import { useLayoutEffect } from "react";
import { isOutside, type Pair } from "../chat.ts";
import { useDraft } from "../hooks/useDraft.ts";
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
  const draft = (thread: string) =>
    `post:${thread}${pair ? `/${pair.a}/${pair.b}` : ""}`;
  const draftKey = draft(state.selected ?? "new");
  // The recipient goes with the text: a restored draft never changes hands.
  // `choice` is what the human picked; `held` what the picker showed for the
  // unsent text, also when they did not touch it.
  const choice = useDraft(`to:${draftKey}`);
  const held = useDraft(`held:${draftKey}`);
  const written = useDraft(draftKey).text !== "";
  const to = held.text || choice.text;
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
  // Held from the first character, forgotten when the text is sent or emptied.
  useLayoutEffect(() => {
    const next = written ? target : "";
    if (next !== held.text) held.setText(next);
  });
  const pick = (value: string) => {
    choice.setText(value);
    held.setText(written ? value : "");
  };

  const send = async (body: string) => {
    if (!target) throw new Error("no agent to send to");
    try {
      const thread = await onPost(target, body);
      if (state.selected !== null || typeof thread !== "string") return;
      // The first message opens its thread: the choice and what was typed
      // meanwhile go along, and New thread starts afresh.
      const next = draft(thread);
      choice.store.write(`to:${next}`, choice.store.text(choice.key));
      choice.setText("");
      return next;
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
          onChange={pick}
        />
        <Composer
          draftKey={draftKey}
          onSend={send}
          label={`message to ${name} in ${where}`}
          placeholder={`Message ${name}…`}
        />
      </div>
      <p className="keys">Enter to send · Shift+Enter for a new line</p>
    </div>
  );
}
