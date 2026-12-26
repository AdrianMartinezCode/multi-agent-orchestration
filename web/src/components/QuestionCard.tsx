import { useState } from "react";
import { useDraft } from "../hooks/useDraft.ts";
import { usePending } from "../hooks/usePending.ts";
import type { Question } from "../wire.ts";
import { Markdown } from "./Markdown.tsx";
import { Avatar, ignoreDoubleClick } from "./ui.tsx";

/** `confirm` is the `at` of the relayed answer the human confirms (ADR 0144). */
export type Answer = { choices?: string[]; text?: string; confirm?: string };

type Props = {
  question: Question;
  /** A returned promise keeps the buttons off until it settles. */
  onAnswer: (id: string, answer: Answer) => unknown;
  /** Omitted inside the chat, where the thread is the one shown. */
  onSelect?: (thread: string) => void;
  /** In the chat: no card header, the row's head already names the agent. */
  inline?: boolean;
};

/**
 * An agent's question (ADR 0055): one click per option, or tick several and
 * send when `multiple`; "Other…" sends free text, with any ticked options.
 */
export function QuestionCard({
  question: q,
  onAnswer,
  onSelect,
  inline = false,
}: Props) {
  const [picked, setPicked] = useState<string[]>([]);
  const { text, setText } = useDraft(`question:${q.id}`);
  const [opened, setOpened] = useState(q.options.length === 0);
  // Another card of this question may have typed it: what is sent is shown.
  const other = opened || text !== "";
  const proposal = q.proposal;
  const [busy, run] = usePending();
  const send = (a: Answer) => run(() => onAnswer(q.id, a));
  const toggle = (o: string) =>
    setPicked((p) => (p.includes(o) ? p.filter((x) => x !== o) : [...p, o]));
  const submit = () =>
    send({
      ...(picked.length > 0 && { choices: picked }),
      ...(text.trim() && { text: text.trim() }),
    });
  const ready = picked.length > 0 || text.trim() !== "";

  return (
    <section
      // The chat's card is where the pinned banner's Answer button goes to.
      {...(inline && { id: `question-${q.id}`, tabIndex: -1 })}
      className={`card needs question${inline ? " inline" : ""}`}
      aria-label={`${inline ? "answer" : "question"} ${q.id} from ${q.agent}`}
      onClickCapture={ignoreDoubleClick}
    >
      <h4 className="card-head" tabIndex={-1}>
        <Avatar id={q.agent} />
        <span>
          <b>{q.agent}</b> asks you
        </span>
        <span className="mono muted">{q.id}</span>
      </h4>
      <Markdown text={q.question} />
      {proposal && (
        <div className="proposal">
          {/* Plain text: an outside session's words, not markdown. */}
          <p className="proposal-text">
            Proposed by {proposal.by}: {proposal.answer}
          </p>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => send({ confirm: proposal.at })}
          >
            Confirm
          </button>
        </div>
      )}
      <div className="options">
        {q.options.map((o) =>
          q.multiple ? (
            <label key={o} className="option">
              <input
                type="checkbox"
                checked={picked.includes(o)}
                onChange={() => toggle(o)}
              />
              {o}
            </label>
          ) : (
            <button
              key={o}
              type="button"
              className="btn secondary option"
              disabled={busy}
              onClick={() => send({ choices: [o] })}
            >
              {o}
            </button>
          ),
        )}
        {q.options.length > 0 && !other && (
          <button
            type="button"
            className="btn ghost"
            onClick={() => setOpened(true)}
          >
            Other…
          </button>
        )}
      </div>
      {other && (
        <textarea
          aria-label="your answer"
          rows={2}
          value={text}
          onChange={(e) => {
            // Emptying the box must not take it away from under the cursor.
            setOpened(true);
            setText(e.target.value);
          }}
        />
      )}
      <div className="card-foot">
        {onSelect ? (
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => onSelect(q.thread)}
          >
            Open thread {q.thread}
          </button>
        ) : (
          <span />
        )}
        {(q.multiple || other) && (
          <button
            type="button"
            className="btn primary"
            disabled={!ready || busy}
            onClick={submit}
          >
            Send answer
          </button>
        )}
      </div>
    </section>
  );
}
