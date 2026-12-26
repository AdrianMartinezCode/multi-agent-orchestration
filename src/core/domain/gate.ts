export type GateDecision = "allow" | "deny" | "ask";

/**
 * `rule` names the rule that decided, e.g. "can_message/2". `detail` is what
 * the gate recorded around the decision, when the gate records it.
 */
export type GateResult = {
  decision: GateDecision;
  rule: string;
  detail?: GateDetail;
};

/**
 * What a turn step and a live event keep of a decision: the answer and the
 * rule, never the detail (the proof trace is megabytes; the audit entry and
 * `gate_traces` keep it). `detail?: never` makes a whole `GateResult` a
 * compile error here.
 */
export type StepDecision = {
  decision: GateDecision;
  rule: string;
  detail?: never;
};

export const stepDecision = (r: GateResult): StepDecision => ({
  decision: r.decision,
  rule: r.rule,
});

/** The last step of the gate that changed the answer (decide/4's four steps). */
export type GateLayer =
  | "decide_rule"
  | "team"
  | "agent"
  | "taint"
  | "grant"
  | "error";

/**
 * What the gate keeps with a decision: the answer of its first step, the layer
 * that made the final one, the decision facts as `writeq` text, the version of
 * the rule files, and the proof tree as JSON when it was traced.
 */
export type GateDetail = {
  base: { decision: GateDecision; rule: string };
  layer: GateLayer;
  facts: string[];
  rulesVersion: string;
  /** The sha256 of each rules file by repo path, kept once per version. */
  rulesFiles?: Record<string, string>;
  /** The action as a `writeq` term, so the decision can be explained again. */
  term?: string;
  trace?: string;
};

/** What the audit entry of a decision adds to its answer: the result's detail, if any. */
export function auditDetail(result: GateResult): Partial<GateDetail> {
  return result.detail ?? {};
}

type Answer = { decision: GateDecision; rule: string };

/**
 * The layer behind a final answer, from the answers after `decide_rule/4`,
 * after the team and agent levels, after taint, and at the end. A change by a
 * level is `team` when its rule is named `team:<id>:…`, else `agent`.
 */
export function layerOf(
  steps: [rule: Answer, levels: Answer, taint: Answer, final: Answer],
): GateLayer {
  const same = (a: Answer, b: Answer) =>
    a.decision === b.decision && a.rule === b.rule;
  const [rule, levels, taint, final] = steps;
  if (!same(taint, final)) return "grant";
  if (!same(levels, taint)) return "taint";
  if (!same(rule, levels)) {
    return levels.rule.startsWith("team:") ? "team" : "agent";
  }
  return "decide_rule";
}

/** "can_message/2" → "can_message". */
export function ruleName(rule: string): string {
  return rule.replace(/\/\d+$/, "");
}

const LOOSENS = "[loosens:";

/**
 * The rule a team or agent rule loosened, from a name the gate gave it:
 * "team:t:allow_ls[loosens:bash_allowed/2]" → "bash_allowed/2"; undefined for
 * a name that loosened nothing (ADR 0148).
 */
export function loosenedRule(rule: string): string | undefined {
  const at = rule.indexOf(LOOSENS);
  if (at === -1 || !rule.endsWith("]")) return undefined;
  return rule.slice(at + LOOSENS.length, -1);
}

/** What to do instead, for a rule whose name alone does not tell. */
const HINTS: Record<string, string> = {
  git_wildcard_option:
    "a git word may not start with a wildcard or - before one: write ./* for files",
};

/** Text shown in `log` and returned to the model, e.g. "denied by can_message". */
export function describeDecision(result: GateResult): string {
  const verb = {
    allow: "allowed",
    deny: "denied",
    ask: "needs approval",
  }[result.decision];
  const name = ruleName(result.rule);
  const hint = HINTS[name];
  return `${verb} by ${name}${hint ? ` (${hint})` : ""}`;
}

/** A value the gate's rules see: strings become atoms, arrays become lists. */
export type PlValue = string | number | PlValue[];

/** A fact the gate's rules see: `name(args...)`. */
export type Fact = { name: string; args: PlValue[] };
