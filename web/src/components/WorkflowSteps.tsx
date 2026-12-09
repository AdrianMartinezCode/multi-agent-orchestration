import type { WorkflowRun, WorkflowStep } from "../wire.ts";
import { loopsOf, runsAtSteps } from "../workflows.ts";
import { Avatar, Icon } from "./ui.tsx";

/**
 * The steps as a sequence of cards (a column on a phone): place and id, title,
 * who does it or that you approve, and how many runs are there now. The loops
 * back to an earlier step are said under the sequence.
 */
export function WorkflowSteps({
  steps,
  runs,
}: {
  steps: WorkflowStep[];
  runs: WorkflowRun[];
}) {
  const at = runsAtSteps(runs);
  const loops = loopsOf(steps);
  return (
    <>
      <ol className="wf-steps" aria-label="Steps">
        {steps.map((s, i) => (
          <li
            key={s.id}
            className={`wf-step${at[s.id] ? " now" : ""}`}
            aria-current={at[s.id] ? "step" : undefined}
          >
            <span className="step-k">{`${i + 1} · ${s.id}`}</span>
            <span className="step-title">{s.title}</span>
            {s.gate === "human" ? (
              <span className="step-who">
                <Icon.Gate size={14} aria-hidden="true" />
                you approve (gate: human)
              </span>
            ) : s.agent ? (
              <span className="step-who">
                <Avatar id={s.agent} />
                {s.agent}
              </span>
            ) : (
              <span className="step-who muted">no agent named</span>
            )}
            {at[s.id] ? (
              <span className="chip at">{`${at[s.id]} run here`}</span>
            ) : null}
          </li>
        ))}
      </ol>
      {loops.map((l) => (
        <p key={`${l.from}>${l.to}`} className="wf-loop">
          <Icon.Loop size={14} aria-hidden="true" />
          {l.text}
        </p>
      ))}
    </>
  );
}
