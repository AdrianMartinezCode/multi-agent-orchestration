import { useLayoutEffect, useRef, useState } from "react";
import type { ChatItem, Pair } from "../chat.ts";
import { liveInThread, partial, type Row, type UiState } from "../model.ts";
import { groupHops, type HopItem, rowView } from "../rows.ts";
import { targetName } from "../teams.ts";
import { plainTitle } from "../thread.ts";
import type { Question, StoredMessage } from "../wire.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { Bubble } from "./Bubble.tsx";
import { FailedMessage } from "./FailedMessage.tsx";
import { HopGroupRow } from "./HopGroupRow.tsx";
import { LiveMetrics } from "./LiveMetrics.tsx";
import { Markdown } from "./Markdown.tsx";
import { type Answer, QuestionCard } from "./QuestionCard.tsx";
import { groupTools, ToolGroup } from "./ToolGroup.tsx";
import { Avatar, Icon } from "./ui.tsx";

/** 42 s → `0:42`, 125 s → `2:05`. */
const mmss = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

type Props = {
  state: UiState;
  items: ChatItem[];
  onOpen: (pair: Pair) => void;
  /** Answers a pending question from the chat (ADR 0057). */
  onAnswer?: (id: string, answer: Answer) => void;
  onDecide?: (id: string, approve: boolean, reason?: string) => void;
  /** Sends a failed message again (ADR 0113). */
  onRetry?: (m: StoredMessage) => void;
  /** Opens an agent's details, where a turn's steps are. */
  onDetails?: (agent: string) => void;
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

const firstLine = (text: string) => {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  return plainTitle(line.replace(/^[#>\-*\s]+/, "")).slice(0, 120);
};

/** The main chat of the selected thread, plus what runs and waits in it now. */
export function Transcript({
  state,
  items,
  onOpen,
  onAnswer,
  onDecide,
  onRetry,
  onDetails,
}: Props) {
  const box = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const thread = state.selected;
  const thinking = Object.values(state.thinking).filter(
    (m) => m.thread === thread,
  );
  const live = thread ? liveInThread(state, thread) : [];

  // Keep following new rows only when the reader was already at the bottom.
  // Scrolled up, new rows are counted against what was there at the bottom.
  const [scrolledUp, setScrolledUp] = useState(false);
  const seen = useRef(0);
  const total = items.length + thinking.length;
  useLayoutEffect(() => {
    const el = box.current;
    if (el && atBottom.current) {
      el.scrollTop = el.scrollHeight;
      seen.current = total;
    }
  });
  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    setScrolledUp(!atBottom.current);
  };
  const fresh = scrolledUp ? total - seen.current : 0;
  const jump = () => {
    const el = box.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    atBottom.current = true;
    seen.current = total;
    setScrolledUp(false);
  };

  const hop = (item: HopItem) => {
    const m = item.row.message;
    return (
      <div key={item.key} className="hop">
        <Avatar id={m.from} />
        <span className="hop-who">
          <b>{m.from}</b> →{" "}
          {m.team ? (
            <>
              <b>{targetName(`team:${m.team}`, state.teams)}</b> via{" "}
              <b>{m.to}</b>
            </>
          ) : (
            <b>{m.to}</b>
          )}
        </span>
        <span className="hop-text">{firstLine(m.body)}</span>
        {m.status === "failed" && <span className="mark error">failed</span>}
        <button
          type="button"
          className="btn ghost sm"
          aria-label={`Open ${m.from} ↔ ${
            m.team ? `${targetName(`team:${m.team}`, state.teams)} via ` : ""
          }${m.to}`}
          onClick={() => onOpen(item.pair)}
        >
          Open
        </button>
      </div>
    );
  };

  const views = groupHops(groupTools(items)).flatMap((item) => {
    if (item.kind === "tools")
      return [
        <ToolGroup
          key={item.key}
          group={item}
          approvalId={state.approvals.find((a) => a.thread === thread)?.id}
        />,
      ];
    if (item.kind === "hops")
      return [
        <HopGroupRow
          key={item.key}
          group={item}
          target={(m) =>
            m.team ? targetName(`team:${m.team}`, state.teams) : m.to
          }
        >
          {item.items.map(hop)}
        </HopGroupRow>,
      ];
    if (item.kind === "link") return [hop(item)];
    const row = item.row;
    if (row.type === "message") {
      const m = row.message;
      return [
        <Bubble
          key={item.key}
          from={m.from}
          to={m.to}
          at={row.at}
          body={m.body}
          {...(m.team && { team: targetName(`team:${m.team}`, state.teams) })}
        />,
        <FailedMessage
          key={`${item.key}-failed`}
          m={m}
          state={state}
          {...(onRetry && { onRetry })}
        />,
      ];
    }
    if (row.type === "turn") {
      return row.turn.outputText.trim()
        ? [
            <Bubble
              key={item.key}
              from={row.turn.agent}
              at={row.at}
              body={row.turn.outputText}
              {...(row.turn.metrics?.model && {
                model: row.turn.metrics.model,
              })}
            />,
          ]
        : [
            <div key={item.key} className="line note">
              <span className="line-head">
                <Avatar id={row.turn.agent} /> <b>{row.turn.agent}</b> finished
                with no reply
              </span>
              {onDetails && (
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => onDetails(row.turn.agent)}
                >
                  Details
                </button>
              )}
            </div>,
          ];
    }
    // A pending question shows once, at the end of the chat.
    if (onAnswer && pendingQuestion(state, row)) return [];
    const v = rowView(row);
    if (!v) return [];
    const text = v.head.join("");
    return [
      <div key={item.key} className={`line ${v.kind}`}>
        <span className="line-head">{text.trim()}</span>
        {v.body !== undefined && (
          <div className="body">
            <Markdown text={v.body} />
          </div>
        )}
      </div>,
    ];
  });

  const questions = state.questions.filter((q) => q.thread === thread);
  const approvals = state.approvals.filter((a) => a.thread === thread);

  return (
    <div className="transcript-wrap">
      <div
        className="transcript"
        ref={box}
        onScroll={onScroll}
        aria-label="Conversation"
        role="log"
      >
        {views}
        {thinking.map((m) => {
          const uses = live.filter((u) => u.messageId === m.id);
          const ms = uses[0]?.metrics.durationMs;
          return (
            <div key={`thinking-${m.id}`} className="line thinking">
              <span className="line-head">
                <Avatar id={m.to} /> <b>{m.to}</b> is thinking
                {ms ? ` · ${mmss(ms)}` : "…"}
              </span>
              <LiveMetrics uses={uses} />
            </div>
          );
        })}
        {onAnswer &&
          questions.map((q) => (
            <QuestionCard key={q.id} question={q} onAnswer={onAnswer} inline />
          ))}
        {onDecide &&
          approvals.map((a) => (
            <ApprovalCard key={a.id} approval={a} onDecide={onDecide} />
          ))}
        {views.length === 0 && thinking.length === 0 && (
          <div className="empty">
            {thread === null ? (
              <>
                <h2>No thread selected</h2>
                <p>
                  Pick one under Threads, or write below to start a new one.
                </p>
              </>
            ) : state.loaded && !partial(state) ? (
              <p>Nothing here yet.</p>
            ) : !state.loaded ? (
              <p>Loading…</p>
            ) : null}
          </div>
        )}
      </div>
      {fresh > 0 && (
        <button type="button" className="btn jump" onClick={jump}>
          <Icon.Down aria-hidden="true" size={16} />
          {fresh} new · Jump to latest
        </button>
      )}
    </div>
  );
}
