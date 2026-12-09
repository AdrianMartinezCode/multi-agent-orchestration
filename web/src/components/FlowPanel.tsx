import { type KeyboardEvent, useEffect, useState } from "react";
import type { Pair } from "../chat.ts";
import { useGraph } from "../hooks/data.ts";
import type { UiState } from "../model.ts";
import type { LiveUse } from "../selectors.ts";
import type { Timeline } from "../timeline.ts";
import type { ThreadSummary } from "../wire.ts";
import { Conversation } from "./Conversation.tsx";
import { FlowTree, type SubagentChoice } from "./FlowTree.tsx";
import { PeopleTab } from "./PeopleTab.tsx";
import { SubagentRuns } from "./SubagentRuns.tsx";
import { ThreadMetrics } from "./ThreadMetrics.tsx";
import { TimelineView } from "./TimelineView.tsx";
import type { Shown } from "./ui.tsx";

/** What the Flow tab shows under the tree. */
export type Side =
  | { kind: "pair"; pair: Pair }
  | ({ kind: "subagent" } & SubagentChoice)
  | null;

type Props = {
  thread: string | null;
  /** For the People tab: who is in the thread and how each stands. */
  state: UiState;
  summary?: ThreadSummary | undefined;
  states: Record<string, Shown>;
  side: Side;
  onSide: (side: Side) => void;
  onDetails: (agent: string) => void;
  onError: (e: unknown) => void;
  /** Hides the panel where it is a drawer (narrow screens). */
  onClose: () => void;
  /** This thread's running turns with live metrics (ADR 0057). */
  live?: (LiveUse & { agent: string })[];
  /** One lane per agent for the Timeline tab (ADR 0113). */
  timeline?: Timeline;
};

const TABS = [
  { id: "people", label: "People" },
  { id: "flow", label: "Flow" },
  { id: "metrics", label: "Metrics" },
  { id: "timeline", label: "Timeline" },
] as const;
type Tab = (typeof TABS)[number]["id"];

/**
 * The thread's details (ADR 0111, design step 6): People (the agents in this
 * thread and its total), Flow (the subconversation outline), Metrics and Timeline.
 */
export function FlowPanel({
  thread,
  state,
  summary,
  states,
  side,
  onSide,
  onDetails,
  onError,
  onClose,
  live = [],
  timeline = { lanes: [], from: 0, to: 0 },
}: Props) {
  const [tab, setTab] = useState<Tab>("people");
  // A new thread has no messages yet: the fetch fails and the tree stays empty.
  const fetched = useGraph(thread);
  const graph = fetched.error ? null : fetched.data;
  // Picking a row somewhere else (the transcript's "Open") shows it here.
  useEffect(() => {
    if (side !== null) setTab("flow");
  }, [side]);

  const move = (e: KeyboardEvent, i: number) => {
    const next =
      e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const target = TABS[(next + TABS.length) % TABS.length];
    if (target) {
      setTab(target.id);
      document.getElementById(`details-tab-${target.id}`)?.focus();
    }
  };

  return (
    <aside className="flow" aria-label="Details">
      <div className="side-head">
        <div className="tabs" role="tablist" aria-label="Details">
          {TABS.map((t, i) => (
            <button
              key={t.id}
              id={`details-tab-${t.id}`}
              type="button"
              role="tab"
              className={`tab${tab === t.id ? " selected" : ""}`}
              aria-selected={tab === t.id}
              aria-controls="details-panel"
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
              onKeyDown={(e) => move(e, i)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn ghost sm flow-close"
          aria-expanded="true"
          onClick={onClose}
        >
          Hide
        </button>
      </div>
      <div
        id="details-panel"
        role="tabpanel"
        aria-labelledby={`details-tab-${tab}`}
        className="details-body"
      >
        {thread === null ? (
          <p className="empty">
            Messages between agents in this thread show here.
          </p>
        ) : tab === "people" ? (
          <PeopleTab
            state={state}
            thread={thread}
            summary={summary}
            onDetails={onDetails}
            onError={onError}
          />
        ) : tab === "metrics" ? (
          <ThreadMetrics thread={thread} live={live} onError={onError} />
        ) : tab === "timeline" ? (
          <TimelineView timeline={timeline} />
        ) : !graph ? (
          <p className="empty">
            Messages between agents in this thread show here as a tree.
          </p>
        ) : (
          <>
            <div className="tree-box">
              <FlowTree
                graph={graph}
                states={states}
                selected={side?.kind === "pair" ? side.pair : null}
                selectedSubagent={
                  side?.kind === "subagent"
                    ? { agent: side.agent, type: side.type }
                    : null
                }
                onSelect={(pair) => onSide({ kind: "pair", pair })}
                onSubagent={(s) => onSide({ kind: "subagent", ...s })}
                onDetails={onDetails}
              />
            </div>
            {side === null ? (
              <p className="hint">
                Select a row to read that subconversation and write into it.
              </p>
            ) : side.kind === "subagent" ? (
              <SubagentRuns
                thread={thread}
                agent={side.agent}
                type={side.type}
                onClose={() => onSide(null)}
                onDetails={onDetails}
                onError={onError}
              />
            ) : (
              <Conversation
                thread={thread}
                pair={side.pair}
                onClose={() => onSide(null)}
                onError={onError}
              />
            )}
          </>
        )}
      </div>
    </aside>
  );
}
