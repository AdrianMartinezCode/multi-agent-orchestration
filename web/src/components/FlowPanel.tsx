import { type KeyboardEvent, useEffect, useState } from "react";
import { api } from "../api.ts";
import type { Pair } from "../chat.ts";
import type { LiveUse } from "../selectors.ts";
import type { ThreadGraph } from "../wire.ts";
import { Conversation } from "./Conversation.tsx";
import { FlowTree, type SubagentChoice } from "./FlowTree.tsx";
import { SubagentRuns } from "./SubagentRuns.tsx";
import { ThreadMetrics } from "./ThreadMetrics.tsx";
import type { Shown } from "./ui.tsx";

/** What the Flow tab shows under the tree. */
export type Side =
  | { kind: "pair"; pair: Pair }
  | ({ kind: "subagent" } & SubagentChoice)
  | null;

type Props = {
  thread: string | null;
  /** Bumped when messages arrive, so the graph and messages are fetched again. */
  version: number;
  states: Record<string, Shown>;
  side: Side;
  onSide: (side: Side) => void;
  onDetails: (agent: string) => void;
  onError: (e: unknown) => void;
  /** Hides the panel where it is a drawer (narrow screens). */
  onClose: () => void;
  /** This thread's running turns with live metrics (ADR 0057). */
  live?: (LiveUse & { agent: string })[];
};

const TABS = [
  { id: "flow", label: "Flow" },
  { id: "metrics", label: "Metrics" },
] as const;
type Tab = (typeof TABS)[number]["id"];

/** The thread's details (ADR 0108): tabs Flow (the subconversation outline) and Metrics. */
export function FlowPanel({
  thread,
  version,
  states,
  side,
  onSide,
  onDetails,
  onError,
  onClose,
  live = [],
}: Props) {
  const [graph, setGraph] = useState<ThreadGraph | null>(null);
  const [tab, setTab] = useState<Tab>("flow");
  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the refetch trigger
  useEffect(() => {
    if (thread === null) return setGraph(null);
    let on = true;
    api.graph(thread).then(
      (g) => on && setGraph(g),
      () => on && setGraph(null), // a new thread has no messages yet
    );
    return () => {
      on = false;
    };
  }, [thread, version]);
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
        ) : tab === "metrics" ? (
          <ThreadMetrics
            thread={thread}
            version={version}
            live={live}
            onError={onError}
          />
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
                version={version}
                onClose={() => onSide(null)}
                onDetails={onDetails}
                onError={onError}
              />
            ) : (
              <Conversation
                thread={thread}
                pair={side.pair}
                version={version}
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
