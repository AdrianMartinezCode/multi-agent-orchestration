import { toolSubject } from "../rows.ts";
import { nestSteps, type StepNode } from "../steps.ts";
import type { TurnStep } from "../wire.ts";
import { Markdown } from "./Markdown.tsx";

const shortRule = (rule: string) => rule.replace(/\/\d+$/, "");

function Step({ step }: { step: TurnStep }) {
  if (step.kind === "model_call") {
    return (
      <div className="head">
        model reply {step.round}
        {step.calls?.length ? ` → calls ${step.calls.join(", ")}` : ""}
      </div>
    );
  }
  const d = step.decision;
  const subject = toolSubject(step.args);
  const type = step.args.subagent_type;
  return (
    <>
      <div className="head">
        <b>{step.name}</b>
        {typeof type === "string" && ` subagent ${type}`}
        {subject && ` ${subject}`}
        {d && ` · ${d.decision} by ${shortRule(d.rule)}`}
      </div>
      <pre className="args">{JSON.stringify(step.args, null, 2)}</pre>
      {step.result && <div className="result">{step.result}</div>}
    </>
  );
}

function Node({ node }: { node: StepNode }) {
  const { step, children } = node;
  const cls =
    step.kind === "model_call"
      ? "step model"
      : `step tool ${step.decision?.decision ?? ""}`;
  return (
    <li className={cls}>
      <Step step={step} />
      {step.kind === "model_call" && step.text && (
        <div className="body">
          <Markdown text={step.text} />
        </div>
      )}
      {children.length > 0 && (
        <ol className="steps subagent-steps" aria-label="Subagent steps">
          {children.map((c, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: steps are stored in order and never change
            <Node key={i} node={c} />
          ))}
        </ol>
      )}
    </li>
  );
}

/** A turn's steps (ADR 0045), a subagent's nested under the call that started it (ADR 0048). */
export function TurnSteps({ steps }: { steps: TurnStep[] }) {
  return (
    <ol className="steps">
      {nestSteps(steps).map((n, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: steps are stored in order and never change
        <Node key={i} node={n} />
      ))}
    </ol>
  );
}
