import { useEffect, useMemo, useState } from "react";
import { api } from "../api.ts";
import { isOutside, type Pair } from "../chat.ts";
import { layoutGraph } from "../layout.ts";
import type { LiveUse } from "../model.ts";
import { clock } from "../rows.ts";
import type { ThreadGraph as Graph, StoredMessage } from "../wire.ts";
import { Composer } from "./Composer.tsx";
import { Markdown } from "./Markdown.tsx";
import { SubagentRuns } from "./SubagentRuns.tsx";
import { ThreadGraph } from "./ThreadGraph.tsx";
import { ThreadMetrics } from "./ThreadMetrics.tsx";

type Props = {
  thread: string | null;
  /** Bumped when messages arrive, so the graph and messages are fetched again. */
  version: number;
  states: Record<string, string>;
  selected: Pair | null;
  onSelect: (pair: Pair | null) => void;
  onDetails: (agent: string) => void;
  onError: (e: unknown) => void;
  /** This thread's running turns with live metrics (ADR 0057). */
  live?: (LiveUse & { agent: string })[];
};

/** The right-hand panel: the thread's subconversation tree and the selected conversation (ADR 0044). */
export function ConversationPanel({
  thread,
  version,
  states,
  selected,
  onSelect,
  onDetails,
  onError,
  live = [],
}: Props) {
  const [graph, setGraph] = useState<Graph | null>(null);
  // A subagent node chosen in the tree; choosing a conversation clears it.
  const [sub, setSub] = useState<{ agent: string; type: string } | null>(null);
  // The thread's metrics panel (ADR 0057); like a subagent, it takes the conversation's place.
  const [metrics, setMetrics] = useState(false);
  const choose = (pair: Pair | null) => {
    setSub(null);
    setMetrics(false);
    onSelect(pair);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new thread drops the choice
  useEffect(() => {
    setSub(null);
    setMetrics(false);
  }, [thread]);
  const [messages, setMessages] = useState<StoredMessage[]>([]);
  const [to, setTo] = useState("");

  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the refetch trigger
  useEffect(() => {
    if (thread === null) return setGraph(null);
    let live = true;
    api.graph(thread).then(
      (g) => live && setGraph(g),
      () => live && setGraph(null), // a new thread has no messages yet
    );
    return () => {
      live = false;
    };
  }, [thread, version]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the refetch trigger
  useEffect(() => {
    if (thread === null || selected === null) return setMessages([]);
    let live = true;
    api.conversation(thread, selected.a, selected.b).then(
      (m) => live && setMessages(m),
      (e) => live && onError(e),
    );
    return () => {
      live = false;
    };
  }, [thread, selected?.a, selected?.b, version]);

  const layout = useMemo(() => (graph ? layoutGraph(graph) : null), [graph]);
  const recipients = selected
    ? [selected.a, selected.b].filter((id) => !isOutside(id))
    : [];
  const target = recipients.includes(to) ? to : (recipients[0] ?? "");

  const send = async (body: string) => {
    if (thread === null || !target) return;
    try {
      await api.post({ to: target, thread, body });
    } catch (e) {
      onError(e);
      throw e;
    }
  };

  if (thread === null || !graph || !layout) {
    return (
      <aside className="panel">
        <h2>Subconversations</h2>
        <p className="hint">
          Messages between agents in this thread show here.
        </p>
      </aside>
    );
  }

  return (
    <aside className="panel">
      <div className="conversation-head">
        <h2>Subconversations</h2>
        <button
          type="button"
          className="link"
          aria-pressed={metrics}
          onClick={() => {
            onSelect(null);
            setSub(null);
            setMetrics((m) => !m);
          }}
        >
          metrics
        </button>
      </div>
      <div className="graph-box">
        <ThreadGraph
          graph={graph}
          layout={layout}
          states={states}
          selected={selected}
          selectedSubagent={sub}
          onSelect={choose}
          onSubagent={(s) => {
            onSelect(null);
            setMetrics(false);
            setSub(s);
          }}
        />
      </div>
      {metrics ? (
        <ThreadMetrics
          thread={thread}
          version={version}
          live={live}
          onClose={() => setMetrics(false)}
          onError={onError}
        />
      ) : sub !== null ? (
        <SubagentRuns
          thread={thread}
          agent={sub.agent}
          type={sub.type}
          version={version}
          onClose={() => setSub(null)}
          onDetails={onDetails}
          onError={onError}
        />
      ) : selected === null ? (
        <p className="hint">
          Select an arrow or an agent to see that conversation.
        </p>
      ) : (
        <section
          className="conversation"
          aria-label={`${selected.a} and ${selected.b}`}
        >
          <div className="conversation-head">
            <h2>
              {selected.a} ↔ {selected.b}
            </h2>
            <button type="button" className="link" onClick={() => choose(null)}>
              close
            </button>
          </div>
          <div className="conversation-messages">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`row ${isOutside(m.from) ? "human" : "msg"}`}
              >
                <div className="head">
                  {`${clock(m.createdAt)}  `}
                  <b>{m.from}</b> → <b>{m.to}</b>
                </div>
                <div className="body">
                  <Markdown text={m.body} />
                </div>
              </div>
            ))}
          </div>
          <div className="conversation-post">
            <label>
              write to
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
        </section>
      )}
    </aside>
  );
}
