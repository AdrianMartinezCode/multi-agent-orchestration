import { fullRows, summaryLine } from "../metrics.ts";
import type { LiveUse } from "../model.ts";
import { approvalWhat, clock } from "../rows.ts";
import type { AgentDetails as Details } from "../wire.ts";
import { Instances } from "./Instances.tsx";
import { Markdown } from "./Markdown.tsx";
import { RunningRow } from "./RunningRow.tsx";
import { TurnSteps } from "./TurnSteps.tsx";

const firstLine = (s: string) => s.split("\n", 1)[0] ?? "";
const shortRule = (rule: string) => rule.replace(/\/\d+$/, "");

/** Sessions, running turns, instances, pending items and the last turns of one agent. */
export function AgentActivity({
  details,
  running,
}: {
  details: Details;
  running: LiveUse[];
}) {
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
                  <td>{clock(s.updatedAt)}</td>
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

      <section aria-label="Pending">
        <h3>Pending</h3>
        {details.pending.length === 0 && details.approvals.length === 0 && (
          <p className="hint">Nothing waiting.</p>
        )}
        <ul className="pending">
          {details.pending.map((m) => (
            <li key={m.id}>
              {m.status} · from <b>{m.from}</b> in {m.thread}:{" "}
              {firstLine(m.body)}
            </li>
          ))}
          {details.approvals.map((a) => (
            <li key={a.id}>
              needs approval {a.id}: {approvalWhat(a)} ({shortRule(a.rule)})
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Loop">
        <h3>Loop: last turns</h3>
        {details.turns.length === 0 && <p className="hint">No turns yet.</p>}
        {details.turns.map((t) => (
          <details key={t.messageId} className="turn">
            <summary>
              {clock(t.at)} · from <b>{t.from}</b> in {t.thread}:{" "}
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
            <TurnSteps steps={t.steps} />
            {t.steps.length === 0 && (
              <p className="hint">
                No steps stored (turn from before steps were kept).
              </p>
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
