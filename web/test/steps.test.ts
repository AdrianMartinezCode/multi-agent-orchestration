import { describe, expect, it } from "vitest";
import { nestSteps } from "../src/steps.ts";
import type { TurnStep } from "../src/wire.ts";

describe("nestSteps", () => {
  it("nests a subagent's steps under the call that started it", () => {
    const steps: TurnStep[] = [
      { kind: "model_call", round: 1 },
      { kind: "tool_call", id: "a1", name: "Agent", args: {} },
      { kind: "model_call", round: 1, parent: "a1", text: "Looking." },
      { kind: "tool_call", id: "b1", parent: "a1", name: "Bash", args: {} },
      { kind: "tool_call", id: "c1", parent: "gone", name: "Read", args: {} },
      { kind: "model_call", round: 2 },
    ];
    const tree = nestSteps(steps);
    expect(tree.map((n) => n.step)).toEqual([
      steps[0],
      steps[1],
      steps[4], // its parent is not in the list
      steps[5],
    ]);
    expect(tree[1]?.children.map((n) => n.step)).toEqual([steps[2], steps[3]]);
  });
});
