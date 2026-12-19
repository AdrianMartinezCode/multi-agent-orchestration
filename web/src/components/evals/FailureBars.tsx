import { type EvalFailure, topFailures } from "../../evals.ts";

/** Failure labels as bars, most first; the count is always printed, the bar only repeats it. */
export function FailureBars({ failures }: { failures: EvalFailure[] }) {
  const top = topFailures(failures);
  const max = Math.max(1, ...top.map((f) => f.count));
  return (
    <ul className="ev-labels">
      {top.map((f) => (
        <li key={f.label}>
          <span className="ev-label-name">{f.label}</span>
          <span className="ev-bar-track" aria-hidden="true">
            <span
              className="ev-bar-fill"
              style={{ width: `${Math.round((f.count / max) * 100)}%` }}
            />
          </span>
          <span className="ev-label-count">{f.count}</span>
        </li>
      ))}
    </ul>
  );
}
