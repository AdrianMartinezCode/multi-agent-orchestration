// The real gate over the label tools (L2 P5): only an agent with labels_evals
// may call them, whatever its id.
import { describe, expect, it } from "vitest";
import type { AgentSpec } from "../../../src/core/agent/domain/model/agent-spec.ts";
import type { GateInput } from "../../../src/core/gate/domain/model/gate-input.ts";
import * as field from "../../../src/features/evals/domain/model/eval-role.ts";
import { evals } from "../../../src/features/evals/index.ts";
import type { FeatureAction } from "../../../src/features/types.ts";
import { AGENTS } from "../../definitions.ts";
import { prolog } from "../../prolog.ts";
import { loadSpecs } from "../../support/definitions.ts";

const agentsDir = AGENTS;
const specs = loadSpecs(agentsDir);
const spec = (id: string): AgentSpec => {
  const s = specs.find((x) => x.id === id);
  if (!s) throw new Error(`no agent ${id}`);
  return s;
};
const { gate } = prolog(agentsDir);

const labeller = {
  ...spec("scout"),
  id: "eval-labeller",
  labelsEvals: true,
} as AgentSpec;

const calling = (s: AgentSpec, kind: string): GateInput => ({
  agent: s.id,
  spec: s,
  action: { kind, verdict: "pass" } as unknown as FeatureAction,
  thread: { id: "task:t_1", hops: 0, turns: 0 },
});

describe.each(["get_label_item", "submit_label"])("%s", (kind) => {
  it("given an agent with labels_evals, then allow", async () => {
    const r = await gate.decide(calling(labeller, kind));
    expect(r).toMatchObject({ decision: "allow", rule: `${kind}/1` });
  });

  it.each(["scout", "eval-lead"])("given %s, then deny", async (id) => {
    const r = await gate.decide(calling(spec(id), kind));
    expect(r).toMatchObject({ decision: "deny", rule: `${kind}/1` });
  });

  it("given eval-judge, then deny", async () => {
    const r = await gate.decide(calling(spec("eval-judge"), kind));
    expect(r.decision).toBe("deny");
  });
});

describe("the labels_evals key", () => {
  it("is a boolean frontmatter key that becomes a labels_evals fact", () => {
    expect(field).toMatchObject({
      LABELS_EVALS: {
        key: "labels_evals",
        type: "boolean",
        specKey: "labelsEvals",
      },
    });
    expect(field.evalsFacts(labeller)).toContainEqual({
      name: "labels_evals",
      args: ["eval-labeller"],
    });
    expect(evals.factNames).toEqual([
      "judges_evals",
      "runs_evals",
      "labels_evals",
    ]);
  });
});
