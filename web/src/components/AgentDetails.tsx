import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { approvalWhat, clock, toolSubject } from "../rows.ts";
import type { AgentDetails as Details, TurnStep } from "../wire.ts";
import { Markdown } from "./Markdown.tsx";

type Props = {
  id: string;
  /** Bumped when messages arrive, so the details are fetched again. */
  version: number;
  onClose: () => void;
};

const firstLine = (s: string) => s.split("\n", 1)[0] ?? "";
const shortRule = (rule: string) => rule.replace(/\/\d+$/, "");

function Step({ step }: { step: TurnStep }) {
  if (step.kind === "model_call") {
    return (
      <li className="step model">
        <div className="head">
          model reply {step.round}
          {step.calls?.length ? ` → calls ${step.calls.join(", ")}` : ""}
        </div>
        {step.text && (
          <div className="body">
            <Markdown text={step.text} />
          </div>
        )}
      </li>
    );
  }
  const d = step.decision;
  const subject = toolSubject(step.args);
  return (
    <li className={`step tool ${d?.decision ?? ""}`}>
      <div className="head">
        <b>{step.name}</b>
        {subject && ` ${subject}`}
        {d && ` · ${d.decision} by ${shortRule(d.rule)}`}
      </div>
      <pre className="args">{JSON.stringify(step.args, null, 2)}</pre>
      {step.result && <div className="result">{step.result}</div>}
    </li>
  );
}

/** Everything about one agent, from `GET /api/agents/:id` (ADR 0045). */
export function AgentDetails({ id, version, onClose }: Props) {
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const def = details?.definition;
  return (
    <div className="overlay">
      <div
        className="details"
        role="dialog"
        aria-modal="true"
        aria-label={`Agent ${id}`}
      >
        <div className="details-head">
          <h2>Agent {id}</h2>
          <button type="button" className="link" onClick={onClose}>
            close
          </button>
        </div>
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
                    <table className="kv">
                      <tbody>
                        {Object.entries(def.frontmatter).map(([k, v]) => (
                          <tr key={k}>
                            <th>{k}</th>
                            <td>
                              {Array.isArray(v)
                                ? v.join(", ") || "—"
                                : String(v)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <h4>Prompt</h4>
                    <pre className="prompt">{def.systemPrompt}</pre>
                    <h4>Memory</h4>
                    {def.memory.trim() ? (
                      <Markdown text={def.memory} />
                    ) : (
                      <p className="hint">No notes yet.</p>
                    )}
                  </>
                )
              )}
            </section>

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
              <p>Can reach: {details.rules.reaches.join(", ") || "nobody"}</p>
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
                  </summary>
                  <ol className="steps">
                    {t.steps.map((s, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: steps are stored in order and never change
                      <Step key={i} step={s} />
                    ))}
                  </ol>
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
    </div>
  );
}
