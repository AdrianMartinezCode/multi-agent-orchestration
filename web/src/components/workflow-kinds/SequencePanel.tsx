import { WorkflowSteps } from "../WorkflowSteps.tsx";
import type { KindPanelProps } from "./types.ts";

/** The default kind: the root files as a sequence of step cards (ADR 0115). */
export function SequencePanel({ detail }: KindPanelProps) {
  if (detail.steps.length === 0) {
    return <p className="muted">No steps: this folder has no root files.</p>;
  }
  return <WorkflowSteps steps={detail.steps} runs={detail.runs} />;
}
