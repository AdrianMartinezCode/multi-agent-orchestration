import { useState } from "react";
import { api } from "../api.ts";
import { when } from "../format.ts";
import { fullRows, summaryLine } from "../metrics.ts";
import type { LiveUse } from "../model.ts";
import type { AgentDetails as Details, TurnStep } from "../wire.ts";
import { Instances } from "./Instances.tsx";
import { Markdown } from "./Markdown.tsx";
import { RunningRow } from "./RunningRow.tsx";
import { TurnSteps } from "./TurnSteps.tsx";

/** A turn's steps once fetched; empty while the fetch runs, `error` when it failed. */
type Loaded = { steps?: TurnStep[]; error?: string };

const firstLine = (s: string) => s.split("\n", 1)[0] ?? "";

/** Sessions, running turns, instances, pending items and the last turns of one agent. */
export function AgentActivity({
  details,
  running,
}: {
  details: Details;
  running: LiveUse[];
}) {
  // A turn's steps are fetched when it is first opened and kept by message id.
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({});
  const load = (messageId: string, stepCount: number) => {
    const have = loaded[messageId];
    if (stepCount === 0 || (have && !have.error)) return;
    setLoaded((l) => ({ ...l, [messageId]: {} }));
    api.turnSteps(details.id, messageId).then(
      (steps) => setLoaded((l) => ({ ...l, [messageId]: { steps } })),
      (e: unknown) =>
        setLoaded((l) => ({
          ...l,
          [messageId]: { error: e instanceof Error ? e.message : String(e) },
        })),
    );
  };

  return (
    <>
      <section aria-label="Sessions">
        <h3>Sessions</h3>
        {details.sessions.length === 0 ? (
          <p className="hint">No Claude Code sessions.</p>
        ) : (
          <table className="grid">
            <thead>
              <tr>
                <th>thread</th>
                <th>session</th>
                <th>updated</th>
              </tr>
            </thead>
            <tbody>
              {details.sessions.map((s) => (
                <tr key={s.thread}>
                  <td>{s.thread}</td>
                  <td>
                    <code>{s.sessionId}</code>
                  </td>
                  <td>{when(s.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-label="Running">
        <h3>Running now</h3>
        {running.length === 0 ? (
          <p className="hint">No turn running.</p>
        ) : (
          <table className="grid">
            <thead>
              <tr>
                <th>thread</th>
                <th>context</th>
                <th>tokens</th>
                <th>memory</th>
                <th>CPU</th>
                <th>time</th>
              </tr>
            </thead>
            <tbody>
              {running.map((u) => (
                <RunningRow key={u.messageId} use={u} />
              ))}
            </tbody>
          </table>
        )}
      </section>

      <Instances instances={details.instances} />

      {/* Approvals and questions are under "Waiting on you", from the same state as their cards. */}
      <section aria-label="Queued">
        <h3>Queued messages</h3>
        {details.pending.length === 0 && (
          <p className="hint">No messages queued.</p>
        )}
        <ul className="pending">
          {details.pending.map((m) => (
            <li key={m.id}>
              {m.status} · from <b>{m.from}</b> in {m.thread}:{" "}
              {firstLine(m.body)}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Loop">
        <h3>Loop: last turns</h3>
        {details.turns.length === 0 && <p className="hint">No turns yet.</p>}
        {details.turns.map((t) => (
          <details
            key={t.messageId}
            className="turn"
            onToggle={(e) => {
              if (e.currentTarget.open) load(t.messageId, t.stepCount);
            }}
          >
            <summary>
              {when(t.at)} · from <b>{t.from}</b> in {t.thread}:{" "}
              {firstLine(t.trigger)}
              {t.metrics && (
                <span className="meta"> · {summaryLine(t.metrics)}</span>
              )}
            </summary>
            {t.metrics && (
              <table className="kv turn-metrics" aria-label="metrics">
                <tbody>
                  {fullRows(t.metrics).map(([k, v]) => (
                    <tr key={k}>
                      <th>{k}</th>
                      <td>{v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {t.stepCount === 0 ? (
              <p className="hint">
                No steps stored (turn from before steps were kept).
              </p>
            ) : loaded[t.messageId]?.steps ? (
              <TurnSteps steps={loaded[t.messageId]?.steps ?? []} />
            ) : loaded[t.messageId]?.error ? (
              <p className="hint">
                Could not load steps: {loaded[t.messageId]?.error}
              </p>
            ) : (
              loaded[t.messageId] && <p className="hint">Loading steps…</p>
            )}
            {t.output.trim() && (
              <div className="output">
                <Markdown text={t.output} />
              </div>
            )}
          </details>
        ))}
      </section>
    </>
  );
}
