import { useState } from "react";
import { type EvalFindings, newestFirst, stamp } from "../../evals.ts";
import { Markdown } from "../Markdown.tsx";
import { BehaviourReports } from "./BehaviourReports.tsx";
import { Proposals } from "./Proposals.tsx";

/**
 * `/evals/reports`: behaviour reports first, then the weekly reviews and auditor
 * reports (newest first), then the proposals.
 */
export function ReportsList({
  findings,
  nameOf,
  reveal,
}: {
  findings: EvalFindings;
  nameOf: (target: string) => string;
  /** A behaviour report to open and scroll to. */
  reveal?: string | undefined;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const reports = newestFirst(findings.reports);
  return (
    <div className="ev-reports-view">
      <BehaviourReports nameOf={nameOf} reveal={reveal} />
      <section className="ev-card" aria-label="Reviews and audits">
        <h3>Reviews and audits</h3>
        {reports.length === 0 ? (
          <p className="ev-empty">
            <strong>No reviews yet.</strong> Weekly reviews and auditor reports
            show up here.
          </p>
        ) : (
          <ul className="ev-reports">
            {reports.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className="ev-report-row"
                  aria-expanded={open === r.id}
                  onClick={() => setOpen(open === r.id ? null : r.id)}
                >
                  <span className="ev-report-title">{r.title}</span>
                  <span className="ev-chip">
                    {r.kind === "audit" ? "audit" : "review"}
                  </span>
                  <span className="ev-run-id">
                    {stamp(r.at)} · {r.author}
                  </span>
                </button>
                {open === r.id && (
                  <div className="ev-report-body">
                    <Markdown text={r.markdown} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="ev-card" aria-label="Proposals">
        <h3>Proposals</h3>
        {findings.proposals.length === 0 ? (
          <p className="ev-empty">No proposals yet.</p>
        ) : (
          <Proposals proposals={findings.proposals} />
        )}
      </section>
    </div>
  );
}
