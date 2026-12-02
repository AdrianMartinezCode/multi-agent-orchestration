import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { isOutside, type Pair } from "../chat.ts";
import type { LiveUse } from "../model.ts";
import type { StoredMessage, ThreadGraph } from "../wire.ts";
import { Bubble } from "./Bubble.tsx";
import { Composer } from "./Composer.tsx";
import { FlowTree, type SubagentChoice } from "./FlowTree.tsx";
import { SubagentRuns } from "./SubagentRuns.tsx";
import { ThreadMetrics } from "./ThreadMetrics.tsx";
import type { Shown } from "./ui.tsx";

/** What the panel shows under the tree. */
export type Side =
  | { kind: "pair"; pair: Pair }
  | ({ kind: "subagent" } & SubagentChoice)
  | { kind: "metrics" }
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
  /** Closes the panel where it is a drawer (narrow screens). */
  onClose: () => void;
  /** This thread's running turns with live metrics (ADR 0057). */
  live?: (LiveUse & { agent: string })[];
};

function Conversation({
  thread,
  pair,
  version,
  onClose,
  onError,
}: {
  thread: string;
  pair: Pair;
  version: number;
  onClose: () => void;
  onError: (e: unknown) => void;
}) {
  const [messages, setMessages] = useState<StoredMessage[]>([]);
  const [to, setTo] = useState("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the refetch trigger
  useEffect(() => {
    let live = true;
    api.conversation(thread, pair.a, pair.b).then(
      (m) => live && setMessages(m),
      (e) => live && onError(e),
    );
    return () => {
      live = false;
    };
  }, [thread, pair.a, pair.b, version]);
  const recipients = [pair.a, pair.b].filter((id) => !isOutside(id));
  const target = recipients.includes(to) ? to : (recipients[0] ?? "");
  const send = async (body: string) => {
    if (!target) return;
    try {
      await api.post({ to: target, thread, body });
    } catch (e) {
      onError(e);
      throw e;
    }
  };
  return (
    <section
      className="side-view conversation"
      aria-label={`${pair.a} and ${pair.b}`}
    >
      <div className="side-head">
        <h3>
          {pair.a} ↔ {pair.b}
        </h3>
        <button type="button" className="btn ghost sm" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="side-scroll">
        {messages.map((m) => (
          <Bubble
            key={m.id}
            from={m.from}
            to={m.to}
            at={m.createdAt}
            body={m.body}
          />
        ))}
      </div>
      {recipients.length > 0 && (
        <div className="post side-post">
          <div className="post-row">
            <label className="to">
              <span>To</span>
              <select value={target} onChange={(e) => setTo(e.target.value)}>
                {recipients.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </label>
            <Composer
              onSend={send}
              label={`message to ${target}`}
              placeholder={`Write to ${target} in this thread`}
            />
          </div>
        </div>
      )}
    </section>
  );
}

/** The thread's flow (ADR 0060): the subconversation outline and, below it, what is selected. */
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

  return (
    <aside className="flow" aria-label="Flow">
      <div className="side-head">
        <h2>Flow</h2>
        <button
          type="button"
          className="btn ghost sm flow-close"
          onClick={onClose}
        >
          Close
        </button>
      </div>
      {thread === null || !graph ? (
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
            // Nothing chosen: the thread's metrics fill the space (ADR 0061).
            <>
              <p className="hint">
                Select a row to read that subconversation and write into it.
              </p>
              <ThreadMetrics
                thread={thread}
                version={version}
                live={live}
                onError={onError}
              />
            </>
          ) : side.kind === "metrics" ? (
            <ThreadMetrics
              thread={thread}
              version={version}
              live={live}
              onClose={() => onSide(null)}
              onError={onError}
            />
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
    </aside>
  );
}
