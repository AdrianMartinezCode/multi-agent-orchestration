import { useLayoutEffect, useRef } from "react";
import { rowThread, type UiState } from "../model.ts";
import { clock, rowView } from "../rows.ts";
import { Markdown } from "./Markdown.tsx";

/** The selected thread's rows, plus a line per agent still thinking in it. */
export function Transcript({ state }: { state: UiState }) {
  const box = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const rows =
    state.selected === null
      ? []
      : state.rows.filter((r) => rowThread(state, r) === state.selected);
  const views = rows.flatMap((row, i) => {
    const v = rowView(row);
    return v ? [{ key: i, at: row.at, ...v }] : [];
  });
  const thinking = Object.entries(state.thinking).filter(
    ([, m]) => m.thread === state.selected,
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

  return (
    <div className="transcript" ref={box} onScroll={onScroll}>
      {views.map((v) => (
        <div key={v.key} className={`row ${v.kind}`}>
          <div className="head">
            {`${clock(v.at)}  `}
            {v.head.map((part, i) =>
              // biome-ignore lint/suspicious/noArrayIndexKey: parts are fixed per row
              i % 2 ? <b key={i}>{part}</b> : <span key={i}>{part}</span>,
            )}
          </div>
          {v.body !== undefined && (
            <div className="body">
              <Markdown text={v.body} />
            </div>
          )}
        </div>
      ))}
      {thinking.map(([agent]) => (
        <div key={`thinking-${agent}`} className="row thinking">
          <div className="head">{agent} is thinking…</div>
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
