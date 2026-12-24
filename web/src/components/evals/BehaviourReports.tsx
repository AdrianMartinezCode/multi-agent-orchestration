import { useContext, useEffect, useRef, useState } from "react";
import type { EvalReportView } from "../../../../src/contract/evals.ts";
import { api } from "../../api.ts";
import { stamp } from "../../evals.ts";
import { isUnseen, markSeen, useSeen } from "../../evalsSeen.ts";
import { OpenRouteContext } from "../../hooks/openRoute.ts";
import { useFetched } from "../../hooks/useFetched.ts";
import { formatRoute } from "../../route.ts";
import { Icon } from "../ui.tsx";

const PAGE = 10;

/** Who filed it, in words: the human is "you", the daily check is `system`. */
export const reporterLabel = (reporter: string): string =>
  reporter === "human"
    ? "you"
    : reporter === "system"
      ? "daily check"
      : reporter;

/** The verdict as a chip: the words carry the meaning, the tone only helps. */
export function verdictChip(v: NonNullable<EvalReportView["verdict"]>): {
  text: string;
  tone: "bad" | "warn" | "outline";
} {
  if (v.verdict === "confirmed") {
    return {
      text: v.severity ? `Confirmed · ${v.severity}` : "Confirmed",
      tone:
        v.severity === "high"
          ? "bad"
          : v.severity === "medium"
            ? "warn"
            : "outline",
    };
  }
  return {
    text: {
      "not-reproduced": "Not reproduced",
      "one-off": "One-off",
      "not-an-agent-problem": "Not an agent problem",
    }[v.verdict],
    tone: "outline",
  };
}

export function VerdictChip({
  verdict,
}: {
  verdict: NonNullable<EvalReportView["verdict"]>;
}) {
  const c = verdictChip(verdict);
  return <span className={`ev-chip ev-rep-verdict ${c.tone}`}>{c.text}</span>;
}

/** "6 · 1 investigating · 1 open": the total, then each count that is not zero. */
const countsLine = (reports: EvalReportView[]): string => {
  const n = (s: EvalReportView["status"]) =>
    reports.filter((r) => r.status === s).length;
  return [
    String(reports.length),
    ...(n("investigating") > 0 ? [`${n("investigating")} investigating`] : []),
    ...(n("open") > 0 ? [`${n("open")} open`] : []),
  ].join(" · ");
};

type Props = {
  /** An agent id or `team:<id>`: the drawer's list, with no target on its rows. */
  target?: string;
  /** The name to show for a target. */
  nameOf: (target: string) => string;
  /** A report id to open and scroll to (from "Open report" and "View report"). */
  reveal?: string | null | undefined;
  /** Changes when a report was just filed, so the list fetches again. */
  refresh?: number;
};

/** A link to a task the server named (never one found in the text of a report). */
export function TaskLink({ id }: { id: string }) {
  const open = useContext(OpenRouteContext);
  const route = { view: "tasks", id } as const;
  return (
    <a
      href={formatRoute(route)}
      className="ev-link"
      onClick={(e) => {
        e.preventDefault();
        open(route);
      }}
    >
      {id}
    </a>
  );
}

/**
 * Behaviour reports (ADR 0173), newest first: on Evals › Reports and on an
 * agent's or team's Evals tab. Everything a report says is written by agents and
 * outside sessions, so it is shown as text and nothing in it becomes a link.
 */
export function BehaviourReports({
  target,
  nameOf,
  reveal,
  refresh = 0,
}: Props) {
  const [tries, setTries] = useState(0);
  const { data, error } = useFetched(
    () => api.evalReports(target),
    `evals-reports:${target ?? ""}:${tries}:${refresh}`,
  );
  const seen = useSeen();
  const [open, setOpen] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  // A new verdict stays highlighted until this view is left, so the row does not
  // jump while it is read.
  const held = useRef(new Set<string>());
  const reports = data?.reports ?? [];
  for (const r of reports) if (isUnseen(r, seen)) held.current.add(r.id);

  const toggle = (r: EvalReportView) => {
    const next = open === r.id ? null : r.id;
    setOpen(next);
    if (next !== null && r.reporter === "human" && r.status === "closed")
      markSeen(r.id);
  };
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    if (!reveal || revealed.current === reveal || !data) return;
    const at = data.reports.findIndex((r) => r.id === reveal);
    if (at < 0) return;
    revealed.current = reveal;
    setOpen(reveal);
    setShown((n) => Math.max(n, at + 1));
    const r = data.reports[at];
    if (r && r.reporter === "human" && r.status === "closed") markSeen(r.id);
    requestAnimationFrame(() =>
      document.getElementById(`report-${reveal}`)?.scrollIntoView?.({
        block: "nearest",
      }),
    );
  }, [reveal, data]);

  if (error !== "" && !data) {
    return (
      <div className="mx-error" role="alert">
        <Icon.Alert size={16} aria-hidden="true" />
        <p>{`Couldn't load reports: ${error}.`}</p>
        <button
          type="button"
          className="btn secondary"
          onClick={() => setTries((n) => n + 1)}
        >
          Try again
        </button>
      </div>
    );
  }
  // A drawer shows the card only when its target has a report.
  if (target && (!data || reports.length === 0)) return null;
  return (
    <section className="ev-card" aria-label="Behaviour reports">
      <h3>Behaviour reports</h3>
      {!data ? (
        <p className="ev-empty">Loading reports…</p>
      ) : reports.length === 0 ? (
        <p className="ev-empty">
          <strong>No behaviour reports yet.</strong> When you, an agent or a
          session reports something wrong in an agent or a team, it shows up
          here.
        </p>
      ) : (
        <>
          <p className="ev-tile-sub ev-rep-counts">{countsLine(reports)}</p>
          <ul className="ev-rep-list">
            {reports.slice(0, shown).map((r) => {
              const expanded = open === r.id;
              const fresh =
                r.reporter === "human" &&
                r.status === "closed" &&
                held.current.has(r.id);
              return (
                <li
                  key={r.id}
                  id={`report-${r.id}`}
                  className={`ev-rep-row${fresh ? " new" : ""}`}
                >
                  <button
                    type="button"
                    className="ev-rep-head"
                    aria-expanded={expanded}
                    onClick={() => toggle(r)}
                  >
                    <span className={`ev-chip ev-rep-status ${r.status}`}>
                      {r.status}
                    </span>
                    {!target && (
                      <strong className="ev-rep-target">
                        {nameOf(r.target)}
                      </strong>
                    )}
                    <span className="ev-chip">{r.kind.replace("-", " ")}</span>
                    <span className="ev-rep-what">{r.what}</span>
                    <span className="ev-rep-by">
                      {`by ${reporterLabel(r.reporter)} · ${stamp(r.created_at)}`}
                    </span>
                  </button>
                  <div className="ev-rep-line2">
                    {r.status === "closed" && r.verdict ? (
                      <>
                        {fresh && (
                          <span className="ev-chip ev-rep-newchip">
                            New verdict
                          </span>
                        )}
                        <VerdictChip verdict={r.verdict} />
                        <span className="ev-rep-summary">
                          {r.verdict.summary}
                        </span>
                      </>
                    ) : r.status === "investigating" ? (
                      <span>
                        Investigation{" "}
                        {r.investigation_task ? (
                          <TaskLink id={r.investigation_task} />
                        ) : null}{" "}
                        · no verdict yet
                      </span>
                    ) : (
                      <span>Waits for the weekly review</span>
                    )}
                  </div>
                  {expanded && (
                    <dl className="ev-rep-body">
                      <dt>What happened</dt>
                      <dd className="ev-rep-text">{r.what}</dd>
                      {r.expected && (
                        <>
                          <dt>Expected</dt>
                          <dd className="ev-rep-text">{r.expected}</dd>
                        </>
                      )}
                      {r.verdict && (
                        <>
                          <dt>Verdict</dt>
                          <dd className="ev-rep-text">{r.verdict.summary}</dd>
                        </>
                      )}
                      {r.tasks.length > 0 && (
                        <>
                          <dt>Tasks</dt>
                          <dd>
                            {r.tasks.map((t) => (
                              <TaskLink key={t} id={t} />
                            ))}
                          </dd>
                        </>
                      )}
                      {r.investigation_task && (
                        <>
                          <dt>Investigation</dt>
                          <dd>
                            <TaskLink id={r.investigation_task} />
                            {r.verdict && (
                              <span className="ev-rep-closed">
                                {" "}
                                closed {stamp(r.verdict.closed_at)}
                              </span>
                            )}
                          </dd>
                        </>
                      )}
                    </dl>
                  )}
                </li>
              );
            })}
          </ul>
          {reports.length > shown && (
            <button
              type="button"
              className="btn secondary sm"
              onClick={() => setShown((n) => n + PAGE)}
            >
              Show {reports.length - shown} more
            </button>
          )}
        </>
      )}
    </section>
  );
}
