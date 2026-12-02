import { useLayoutEffect, useRef } from "react";
import type { ChatItem, Pair } from "../chat.ts";
import type { Row, UiState } from "../model.ts";
import { clock, rowView } from "../rows.ts";
import type { Question } from "../wire.ts";
import { Markdown } from "./Markdown.tsx";
import { type Answer, QuestionCard } from "./QuestionCard.tsx";

type Props = {
  state: UiState;
  items: ChatItem[];
  onOpen: (pair: Pair) => void;
  /** Answers a pending question from its row in the chat (ADR 0057). */
  onAnswer?: (id: string, answer: Answer) => void;
};

/** The pending question an `ask_human` audit row stands for, if still unanswered. */
function pendingQuestion(state: UiState, row: Row): Question | undefined {
  if (row.type !== "audit" || row.entry.action !== "ask_human")
    return undefined;
  const { messageId, args } = row.entry;
  return state.questions.find(
    (q) => q.messageId === messageId && q.question === args.question,
  );
}

/** The main chat of the selected thread, plus a line per agent still thinking in it. */
export function Transcript({ state, items, onOpen, onAnswer }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const thinking = Object.values(state.thinking).filter(
    (m) => m.thread === state.selected,
  );

  // Keep following new rows only when the reader was already at the bottom.
  useLayoutEffect(() => {
    const el = box.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  });
  const onScroll = () => {
    const el = box.current;
    if (el)
      atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };

  const views = items.flatMap((item) => {
    if (item.kind === "link") {
      const m = item.row.message;
      return [
        <div key={item.key} className="row link-row">
          <div className="head">
            {`${clock(item.row.at)}  `}
            <b>{m.from}</b> → <b>{m.to}</b>{" "}
            <button
              type="button"
              className="link"
              onClick={() => onOpen(item.pair)}
            >
              open conversation
            </button>
          </div>
        </div>,
      ];
    }
    const v = rowView(item.row);
    if (!v) return [];
    const question = onAnswer && pendingQuestion(state, item.row);
    return [
      <div key={item.key} className={`row ${v.kind}`}>
        <div className="head">
          {`${clock(item.row.at)}  `}
          {v.head.map((part, j) =>
            // biome-ignore lint/suspicious/noArrayIndexKey: parts are fixed per row
            j % 2 ? <b key={j}>{part}</b> : <span key={j}>{part}</span>,
          )}
        </div>
        {question && onAnswer ? (
          <div className="body">
            <QuestionCard question={question} onAnswer={onAnswer} inline />
          </div>
        ) : (
          v.body !== undefined && (
            <div className="body">
              <Markdown text={v.body} />
            </div>
          )
        )}
      </div>,
    ];
  });

  return (
    <div className="transcript" ref={box} onScroll={onScroll}>
      {views}
      {thinking.map((m) => (
        <div key={`thinking-${m.id}`} className="row thinking">
          <div className="head">{m.to} is thinking…</div>
        </div>
      ))}
      {views.length === 0 && thinking.length === 0 && (
        <div className="empty">
          {state.selected === null
            ? "Send a message to start a thread."
            : "Nothing here yet."}
        </div>
      )}
    </div>
  );
}
