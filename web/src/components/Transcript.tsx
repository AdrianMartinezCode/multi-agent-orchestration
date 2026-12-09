import { useLayoutEffect, useRef } from "react";
import type { ChatItem, Pair } from "../chat.ts";
import { liveInThread, type Row, type UiState } from "../model.ts";
import { type RowView, rowView } from "../rows.ts";
import { targetName } from "../teams.ts";
import { failureText, plainTitle } from "../thread.ts";
import type { Question, StoredMessage } from "../wire.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { Bubble } from "./Bubble.tsx";
import { LiveMetrics } from "./LiveMetrics.tsx";
import { Markdown } from "./Markdown.tsx";
import { type Answer, QuestionCard } from "./QuestionCard.tsx";
import { Avatar } from "./ui.tsx";

type Props = {
  state: UiState;
  items: ChatItem[];
  onOpen: (pair: Pair) => void;
  /** Answers a pending question from the chat (ADR 0057). */
  onAnswer?: (id: string, answer: Answer) => void;
  onDecide?: (id: string, approve: boolean, reason?: string) => void;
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

/** A stored message that failed: who stopped and why (ADR 0058, 0060). */
function Failed({ m }: { m: StoredMessage }) {
  if (m.status !== "failed") return null;
  const text = failureText(m.lastError);
  // Your own cancel is not a failure: grey, not red (ADR 0108).
  return (
    <div
      className={`line ${text === "cancelled by you" ? "cancelled" : "failed"}`}
      role="status"
    >
      <b>{m.to}</b> stopped: {text}
    </div>
  );
}

/** Rows a turn's tool calls make: allowed, asked or denied. */
const TOOL_KINDS = new Set(["tool", "asked", "denied"]);

type ToolItem = { key: number; kind: "tools"; agent: string; lines: RowView[] };

/**
 * Consecutive tool rows of one turn become one group (ADR 0061): a real
 * Claude turn makes dozens of tool calls, which drowned the conversation.
 */
function groupTools(items: ChatItem[]): (ChatItem | ToolItem)[] {
  const out: (ChatItem | ToolItem)[] = [];
  let open: (ToolItem & { turn: string | undefined }) | null = null;
  for (const item of items) {
    const row = item.kind === "row" ? item.row : null;
    const v = row?.type === "audit" ? rowView(row) : null;
    if (row?.type === "audit" && v && TOOL_KINDS.has(v.kind)) {
      const turn = row.entry.messageId;
      if (open && open.agent === row.entry.agent && open.turn === turn) {
        open.lines.push(v);
        continue;
      }
      open = {
        key: item.key,
        kind: "tools",
        agent: row.entry.agent,
        turn,
        lines: [v],
      };
      out.push(open);
      continue;
    }
    open = null;
    out.push(item);
  }
  return out;
}

/** One tool call as a line, or several in a group that opens; asks and denials keep it open. */
function ToolGroup({
  group,
  approvalId,
}: {
  group: ToolItem;
  /** The pending approval these asks stand for: the one card is the place to act. */
  approvalId?: string | undefined;
}) {
  const line = (v: RowView, i: number) => (
    <div key={i} className={`line ${v.kind}`}>
      <span className="line-head">{v.head.join("").trim()}</span>
      {v.kind === "asked" && approvalId && (
        <>
          {" "}
          <a
            href={`#approval-${approvalId}`}
            onClick={(e) => {
              e.preventDefault();
              document
                .getElementById(`approval-${approvalId}`)
                ?.scrollIntoView({ block: "center" });
            }}
          >
            Go to the approval
          </a>
        </>
      )}
    </div>
  );
  const [only] = group.lines;
  if (group.lines.length === 1 && only) return line(only, 0);
  const count = (k: string) => group.lines.filter((v) => v.kind === k).length;
  const asked = count("asked");
  const denied = count("denied");
  const last = group.lines.at(-1);
  const latest = last
    ? last.head.join("").trim().replace(`${group.agent} `, "")
    : "";
  return (
    <details className="tools" open={asked + denied > 0}>
      <summary>
        <b>{group.agent}</b> used {group.lines.length} tools
        {denied > 0 && <span className="mark error">{denied} denied</span>}
        <span className="muted latest">latest: {latest}</span>
      </summary>
      {group.lines.map(line)}
    </details>
  );
}

/** The main chat of the selected thread, plus what runs and waits in it now. */
export function Transcript({
  state,
  items,
  onOpen,
  onAnswer,
  onDecide,
}: Props) {
  const box = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const thread = state.selected;
  const thinking = Object.values(state.thinking).filter(
    (m) => m.thread === thread,
  );
  const live = thread ? liveInThread(state, thread) : [];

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

  const views = groupTools(items).flatMap((item) => {
    if (item.kind === "tools")
      return [
        <ToolGroup
          key={item.key}
          group={item}
          approvalId={state.approvals.find((a) => a.thread === thread)?.id}
        />,
      ];
    if (item.kind === "link") {
      const m = item.row.message;
      return [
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
        </div>,
      ];
    }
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
        <Failed key={`${item.key}-failed`} m={m} />,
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
        : [];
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
    <div
      className="transcript"
      ref={box}
      onScroll={onScroll}
      aria-label="Conversation"
      role="log"
    >
      {views}
      {thinking.map((m) => (
        <div key={`thinking-${m.id}`} className="line thinking">
          <span className="line-head">
            <Avatar id={m.to} /> <b>{m.to}</b> is thinking…
          </span>
          <LiveMetrics uses={live.filter((u) => u.messageId === m.id)} />
        </div>
      ))}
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
              <p>Pick one under Threads, or write below to start a new one.</p>
            </>
          ) : (
            <p>Nothing here yet.</p>
          )}
        </div>
      )}
    </div>
  );
}
