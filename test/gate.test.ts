import { beforeAll, describe, expect, it } from "vitest";
import { describeDecision, type Gate, gate, ruleName } from "../src/gate.ts";
import { PrologEngine } from "../src/prolog/engine.ts";
import { createPrologGate } from "../src/prolog/gate.ts";
import { GATE_CASES } from "./gate.cases.ts";

describe("gate", () => {
  it.each(GATE_CASES)("$name", async ({ input, expected }) => {
    await expect(gate(input)).resolves.toEqual(expected);
  });
});

describe("Prolog gate", () => {
  let prologGate: Gate;
  beforeAll(async () => {
    const engine = await PrologEngine.start();
    prologGate = createPrologGate({
      engine,
      rulesDir: "rules",
      agents: () => [],
    });
  });

  it.each(GATE_CASES)("$name", async ({ input, expected }) => {
    await expect(prologGate(input)).resolves.toEqual(expected);
  });
});

describe("describeDecision", () => {
  it("renders the rule without its arity", () => {
    expect(ruleName("can_message/2")).toBe("can_message");
    expect(describeDecision({ decision: "deny", rule: "can_message/2" })).toBe(
      "denied by can_message",
    );
    expect(describeDecision({ decision: "allow", rule: "human_any/0" })).toBe(
      "allowed by human_any",
    );
    expect(
      describeDecision({ decision: "ask", rule: "needs_approval/1" }),
    ).toBe("needs approval by needs_approval");
  });
});
