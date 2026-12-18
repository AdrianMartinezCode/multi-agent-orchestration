import { useState } from "react";
import { money, when } from "../format.ts";
import { plainTitle } from "../thread.ts";
import { OriginChip } from "./OriginChip.tsx";
import { Avatar, Icon, Status } from "./ui.tsx";
import { WorkflowChip } from "./WorkflowChip.tsx";

/** Longer than this, the title is clamped and can be expanded. */
const LONG_TITLE = 70;

/** What the header's second line says about the thread. */
export type ThreadInfo = {
  /** A key of status.ts: `failed`, `waiting` (needs you), `running`, `done`. */
  state: string;
  activeAgents: string[];
  costUsd?: number | undefined;
  budgetUsd?: number | undefined;
  messages: number;
  startedAt?: string | undefined;
  /** The workflow the thread is in, and its step (ADR 0115). */
  workflow?: string | undefined;
  step?: string | undefined;
  /**
   * Who the thread is with: the first message's recipient. A team is `team:x`
   * with its `name`; an agent of a plugin carries `plugin`.
   */
  recipient?: { id: string; plugin?: string; name?: string } | undefined;
};

type Props = {
  thread: string | null;
  title?: string;
  info?: ThreadInfo | undefined;
  /** On a phone: back to the list of threads, which is its own page. */
  onBack?: () => void;
  /** The details drawer's state, for the button shown on narrow screens. */
  flowOpen: boolean;
  onFlow: () => void;
  /** On wide screens: hide the details pane to give the chat the room. */
  detailsHidden?: boolean;
  onHideDetails?: () => void;
  /** Shown while the thread has queued or running work (ADR 0058). */
  onStop?: () => void;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What thread this is, how it stands, and what can be done to it (ADR 0060, design step 5). */
export function ThreadHeader({
  thread,
  title,
  info,
  onBack,
  flowOpen,
  onFlow,
  detailsHidden = false,
  onHideDetails,
  onStop,
}: Props) {
  // Expanded for one thread only: another thread starts clamped again.
  const [openFor, setOpenFor] = useState<string | null>(null);
  const expanded = openFor !== null && openFor === thread;
  const shown = title ? plainTitle(title) : (thread ?? "");
  const long = shown.length > LONG_TITLE;
  const back = onBack && (
    <button
      type="button"
      className="btn secondary back-btn"
      aria-label="Back to threads"
      onClick={onBack}
    >
      <Icon.Back aria-hidden="true" size={18} />
      Threads
    </button>
  );
  if (thread === null) {
    return (
      <header className="thread-head">
        {back}
        <div className="thread-title">
          <h2>New thread</h2>
          <span className="muted">Your next message starts it.</span>
        </div>
      </header>
    );
  }
  const [active, ...others] = info?.activeAgents ?? [];
  return (
    <header className="thread-head">
      {back}
      <div className="thread-title">
        <h2 title={shown} className={long && !expanded ? "clamped" : undefined}>
          {shown}
        </h2>
        {long && (
          <button
            type="button"
            className="btn ghost sm title-toggle"
            aria-expanded={expanded}
            onClick={() => setOpenFor(expanded ? null : thread)}
          >
            {expanded ? "Show less" : "Show full title"}
          </button>
        )}
        <div className="thread-facts muted">
          {info && <Status state={info.state} />}
          {info?.recipient && (
            <span className="fact recipient">
              with{" "}
              {info.recipient.id.startsWith("team:") ? (
                <>
                  {info.recipient.name ?? info.recipient.id}{" "}
                  <span className="mono">{info.recipient.id}</span>
                </>
              ) : (
                <>
                  <Avatar id={info.recipient.id} /> {info.recipient.id}
                  <OriginChip plugin={info.recipient.plugin} />
                </>
              )}
            </span>
          )}
          {info?.workflow && (
            <WorkflowChip workflow={info.workflow} step={info.step} link />
          )}
          {active && (
            <span className="fact">
              <Avatar id={active} />
              {active} thinking
              {others.length > 0 && ` +${others.length}`}
            </span>
          )}
          {info?.costUsd !== undefined && (
            <span className="fact num">
              {info.budgetUsd !== undefined
                ? `${money(info.costUsd)} of ${money(info.budgetUsd)}`
                : money(info.costUsd)}
            </span>
          )}
          {info && (
            <span className="fact num">{plural(info.messages, "message")}</span>
          )}
          {info?.startedAt && (
            <span className="fact num">started {when(info.startedAt)}</span>
          )}
          <span className="mono">{thread}</span>
        </div>
      </div>
      <div className="thread-actions">
        {onStop && (
          <button
            type="button"
            className="btn danger"
            title="Cancel this thread's queued and running messages"
            onClick={onStop}
          >
            Stop
          </button>
        )}
        <button
          type="button"
          className="btn secondary flow-toggle"
          aria-expanded={flowOpen}
          onClick={onFlow}
        >
          Details
        </button>
        {onHideDetails && (
          <button
            type="button"
            className="btn ghost hide-details"
            aria-label={detailsHidden ? "Show details" : "Hide details"}
            title={detailsHidden ? "Show details" : "Hide details"}
            onClick={onHideDetails}
          >
            {detailsHidden ? (
              <Icon.ShowPane aria-hidden="true" size={18} />
            ) : (
              <Icon.HidePane aria-hidden="true" size={18} />
            )}
          </button>
        )}
      </div>
    </header>
  );
}
