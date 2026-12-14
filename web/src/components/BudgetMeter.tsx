import { meter } from "../budget.ts";

/** Spent of a limit as a bar and words; nothing without a limit. `--warn` from 80 % (ADR 0113). */
export function BudgetMeter({
  spent,
  max,
}: {
  spent: number;
  max: number | undefined;
}) {
  const m = meter(spent, max);
  if (!m) return null;
  return (
    <span className={`meter${m.near ? " near" : ""}${m.over ? " over" : ""}`}>
      {/* The words carry the value; the bar is decoration. */}
      <span className="meter-bar" aria-hidden="true">
        <span style={{ width: `${m.pct}%` }} />
      </span>
      <span className="meter-text">{m.text}</span>
    </span>
  );
}
