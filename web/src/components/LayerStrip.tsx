import type {
  Answer,
  LayerStep,
  StepName,
} from "../../../src/contract/gate.ts";
import { DecisionChip } from "./GateBits.tsx";

const LABEL: Record<StepName, (s: LayerStep) => string> = {
  decide_rule: () => "decide_rule/4",
  team: (s) => s.level?.module ?? "team",
  agent: (s) => s.level?.module ?? "agent",
  taint: () => "taint/6",
  grant: () => "grant",
};

const said = (a: Answer) => `${a.decision} ${a.rule}`;

/**
 * The five steps of decide/4 and its result: which step changed the answer is
 * marked with the word "changed" and an underline. Each cell jumps to its goal.
 */
export function LayerStrip({
  steps,
  result,
  onPick,
}: {
  steps: LayerStep[];
  result: Answer;
  onPick: (nodeId: number) => void;
}) {
  return (
    <ol className="gt-strip" aria-label="Layer steps">
      {steps.map((s, i) => {
        const first = s.step === "decide_rule";
        const state = !s.applied
          ? s.step === "grant"
            ? "granted not asserted"
            : "not applied"
          : s.changed
            ? "changed"
            : first
              ? ""
              : "kept";
        return (
          <li key={s.step} className={`gt-cell${s.changed ? " changed" : ""}`}>
            <button type="button" onClick={() => onPick(s.nodeId)}>
              <span className="gt-cell-name">
                {i + 1} · {LABEL[s.step](s)}
              </span>
              {(first || s.changed) && (
                <span className="gt-cell-value">{said(s.out)}</span>
              )}
              {state && <span className="gt-cell-state">{state}</span>}
              {first && s.strength && (
                <span className="gt-cell-state">{s.strength}</span>
              )}
            </button>
          </li>
        );
      })}
      <li className="gt-cell result">
        <span className="gt-cell-name">Result</span>
        <span className="gt-cell-value">
          <DecisionChip d={result.decision} /> {result.rule}
        </span>
      </li>
    </ol>
  );
}
