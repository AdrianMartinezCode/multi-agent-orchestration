import type { TurnStep } from "./wire.ts";

/** A turn step with the steps of the subagent it started, if any (ADR 0048). */
export type StepNode = { step: TurnStep; children: StepNode[] };

/**
 * Nests a subagent's replies and tool calls under the tool call that started
 * it (their `parent`). A step whose parent is not in the list stays on top.
 */
export function nestSteps(steps: TurnStep[]): StepNode[] {
  const nodes = steps.map((step) => ({ step, children: [] as StepNode[] }));
  const byId = new Map<string, StepNode>();
  for (const n of nodes) {
    if (n.step.kind === "tool_call" && n.step.id) byId.set(n.step.id, n);
  }
  return nodes.filter((n) => {
    const parent = n.step.parent ? byId.get(n.step.parent) : undefined;
    if (!parent || parent === n) return true;
    parent.children.push(n);
    return false;
  });
}
