export type GateDecision = "allow" | "deny" | "ask";

/** `rule` names the rule that decided, e.g. "can_message/2". */
export type GateResult = { decision: GateDecision; rule: string };

/** "can_message/2" → "can_message". */
export function ruleName(rule: string): string {
  return rule.replace(/\/\d+$/, "");
}

/** Text shown in `log` and returned to the model, e.g. "denied by can_message". */
export function describeDecision(result: GateResult): string {
  const verb = {
    allow: "allowed",
    deny: "denied",
    ask: "needs approval",
  }[result.decision];
  return `${verb} by ${ruleName(result.rule)}`;
}

/** A value the gate's rules see: strings become atoms, arrays become lists. */
export type PlValue = string | number | PlValue[];

/** A fact the gate's rules see: `name(args...)`. */
export type Fact = { name: string; args: PlValue[] };
