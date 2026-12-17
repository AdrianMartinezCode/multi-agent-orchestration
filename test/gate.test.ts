import { describe, expect, it } from "vitest";
import { createPrologGate } from "../src/adapters/swipl/gate.ts";
import { PrologRules } from "../src/adapters/swipl/rules.ts";
import {
  describeDecision,
  loosenedRule,
  ruleName,
} from "../src/core/domain/gate.ts";
import { CASE_AGENTS, GATE_CASES } from "./gate.cases.ts";
import { engine, RULES_DIR } from "./prolog.ts";

describe("gate (rules/gate.pl)", () => {
  const gate = createPrologGate({
    rules: new PrologRules(engine, RULES_DIR),
    agents: () => CASE_AGENTS,
  });

  it.each(GATE_CASES)("$name", async ({ input, expected }) => {
    await expect(gate(input)).resolves.toEqual(expected);
  });
});

describe("loosenedRule (ADR 0148)", () => {
  it("reads the rule a loosening replaced from the name", () => {
    expect(loosenedRule("team:t:a[loosens:bash_allowed/2]")).toBe(
      "bash_allowed/2",
    );
    expect(loosenedRule("b:y[loosens:team:t:a[loosens:x/1]]")).toBe(
      "team:t:a[loosens:x/1]",
    );
  });

  it("gives undefined for a name that loosened nothing", () => {
    expect(loosenedRule("bash_allowed/2")).toBeUndefined();
    expect(loosenedRule("team:t:no_read")).toBeUndefined();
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
