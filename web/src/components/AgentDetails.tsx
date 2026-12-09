import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { cellText, hideMarkers, soulBody } from "../definition.ts";
import { fullRows, summaryLine } from "../metrics.ts";
import type { LiveUse } from "../model.ts";
import { approvalWhat, clock } from "../rows.ts";
import { targetName } from "../teams.ts";
import type { AgentDetails as Details, TeamView } from "../wire.ts";
import { Drawer } from "./Drawer.tsx";
import { Instances } from "./Instances.tsx";
import { Markdown } from "./Markdown.tsx";
import { ModelRouting } from "./ModelRouting.tsx";
import { RunningRow } from "./RunningRow.tsx";
import { TurnSteps } from "./TurnSteps.tsx";

type Props = {
  id: string;
  /** Bumped when messages arrive, so the details are fetched again. */
  version: number;
  /** Running turns' metrics from live events; newer than the fetched `live` (ADR 0053). */
  live?: LiveUse[];
  /** To name the agent's team; the id shows when it is not loaded. */
  teams?: TeamView[];
  onClose: () => void;
};

const firstLine = (s: string) => s.split("\n", 1)[0] ?? "";
const shortRule = (rule: string) => rule.replace(/\/\d+$/, "");

/** Everything about one agent, from `GET /api/agents/:id` (ADR 0045). */
export function AgentDetails({
  id,
  version,
  live = [],
  teams = [],
  onClose,
}: Props) {
  const [details, setDetails] = useState<Details | null>(null);
  const [error, setError] = useState("");

  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the refetch trigger
  useEffect(() => {
    let live = true;
    api.agent(id).then(
      (d) => live && setDetails(d),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [id, version]);

  const def = details?.definition;
  // Live events win; after a reload, the server's last known metrics fill in.
  const running: LiveUse[] =
    live.length > 0
      ? live
      : (details?.live ?? []).flatMap((t) =>
          t.metrics
            ? [{ messageId: t.messageId, thread: t.thread, metrics: t.metrics }]
            : [],
        );
  return (
    <Drawer title={`Agent ${id}`} onClose={onClose}>
      <div className="details">
        {error && <p className="error">{error}</p>}
        {!details ? (
          !error && <p className="hint">Loading…</p>
        ) : (
          <>
            <section aria-label="Definition">
              <h3>Definition</h3>
              {def && "error" in def ? (
                <p className="error">agent.md does not load: {def.error}</p>
              ) : (
                def && (
                  <>
                    {def.frontmatter.team && (
                      <p className="team-line">
                        Team:{" "}
                        {targetName(`team:${def.frontmatter.team}`, teams)} (
                        <code>team:{def.frontmatter.team}</code>) ·{" "}
                        {def.frontmatter.teamRole ?? "member"}
                      </p>
                    )}
                    <table className="kv">
                      <tbody>
                        {Object.entries(def.frontmatter).map(([k, v]) => (
                          <tr key={k}>
                            <th>{k}</th>
                            <td>{cellText(v)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <h4>Role</h4>
                    <p className="hint">
                      agent.md: the first part of the prompt.
                    </p>
                    <pre className="prompt">{def.systemPrompt}</pre>
                    <section aria-label="Soul" className="soul">
                      <h4>Soul</h4>
                      {def.soul.trim() ? (
                        <>
                          <p className="hint">
                            SOUL.md: stance and voice, read right after the
                            role.
                          </p>
                          <Markdown text={soulBody(def.soul)} />
                        </>
                      ) : (
                        <p className="hint">No SOUL.md.</p>
                      )}
                    </section>
                    <h4>Memory</h4>
                    {hideMarkers(def.memory).trim() ? (
                      <Markdown text={hideMarkers(def.memory)} />
                    ) : (
                      <p className="hint">No notes yet.</p>
                    )}
                  </>
                )
              )}
            </section>

            {def &&
              !("error" in def) &&
              def.frontmatter.route === "provider" &&
              def.frontmatter.model && (
                <ModelRouting model={def.frontmatter.model} version={version} />
              )}

            <section aria-label="Rules">
              <h3>Rules</h3>
              <p className="hint">
                Facts the gate gets about this agent, read from agent.md on
                every decision:
              </p>
              <ul className="facts">
                {details.rules.facts.map((f) => (
                  <li key={f}>
                    <code>{f}</code>
                  </li>
                ))}
              </ul>
              <p>
                Reaches by message:{" "}
                {details.rules.reaches.join(", ") || "nobody"}
              </p>
              <p>
                Rule files:{" "}
                {details.rules.files.map((f) => `rules/${f}`).join(", ") ||
                  "none listed"}
              </p>
            </section>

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
              {details.pending.length === 0 &&
                details.approvals.length === 0 && (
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
                    needs approval {a.id}: {approvalWhat(a)} (
                    {shortRule(a.rule)})
                  </li>
                ))}
              </ul>
            </section>

            <section aria-label="Loop">
              <h3>Loop: last turns</h3>
              {details.turns.length === 0 && (
                <p className="hint">No turns yet.</p>
              )}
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
        )}
      </div>
    </Drawer>
  );
}
