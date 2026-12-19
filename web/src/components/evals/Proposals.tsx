import type { EvalProposal, ProposalOutcome } from "../../evals.ts";

const TONE: Partial<Record<ProposalOutcome, string>> = {
  "waiting for you": " accent",
  confirmed: " ok",
  refuted: " bad",
};

/** Proposals: a title, an outcome chip and the evidence line. Titles wrap; chips do not. */
export function Proposals({ proposals }: { proposals: EvalProposal[] }) {
  return (
    <ul className="ev-prop">
      {proposals.map((p) => (
        <li key={p.id}>
          <span className="ev-prop-title">{p.title}</span>
          <span className={`ev-chip${TONE[p.outcome] ?? ""}`}>{p.outcome}</span>
          <span className="ev-prop-why">
            Evidence: {p.evidence}
            {p.change ? ` · changes ${p.change}` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}
