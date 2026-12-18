// The five layer steps of a trace, from the step rows trace_steps.pl logs.
// A step the rows do not cover (the trace hit its cap, or a level does not
// exist) is filled from the plain answer, so there are always five.
import type {
  Answer,
  Candidate,
  ClauseRef,
  D,
  LayerStep,
  Strength,
  TraceNode,
} from "../../contract/gate.ts";
import { loosenedRule } from "../../core/domain/gate.ts";
import { clauseRefOf } from "./trace.ts";

/** Where the clauses of rules written as `rules:` entries (ADR 0154) really came from. */
export type ClauseSources = {
  /** A ref into a generated file as the entry that wrote it; any other ref as it is. */
  relocate(ref: ClauseRef): ClauseRef;
  /** The entry of `module` (`agent:<id>`) that gives a candidate this name. */
  assigned(module: string, name: string): ClauseRef | undefined;
};

/** The answer after each step of `decide_steps/5`, from the plain query. */
export type PlainSteps = {
  /** After decide_rule/4, after the levels, after taint. */
  after: [Answer, Answer, Answer];
  final: Answer;
};

const str = (v: unknown): string => (typeof v === "string" ? v : String(v));
const num = (v: unknown): number => (typeof v === "number" ? v : Number(v));
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const answer = (d: unknown, r: unknown): Answer => ({
  decision: str(d) as D,
  rule: str(r),
});
const same = (a: Answer, b: Answer) =>
  a.decision === b.decision && a.rule === b.rule;

const VIA = new Set(["restrict", "uses", "rule"]);

/** `[D, S, N, K]` rows of candidates, joined with the `cand` rows logged as they were found. */
function candidates(
  rows: unknown[],
  found: unknown[][],
  module = "",
  sources?: ClauseSources,
): Candidate[] {
  return rows.map((row, i) => {
    const [d, s, n, k] = list(row);
    const c: Candidate = {
      decision: str(d) as D,
      strength: str(s) as Strength,
      name: str(n),
      kind: str(k) as Candidate["kind"],
      via: "rule",
    };
    const f = found.length === rows.length ? found[i] : undefined;
    if (f) {
      if (VIA.has(str(f[6]))) c.via = str(f[6]) as Candidate["via"];
      const clause = clauseRefOf(str(f[7]), num(f[8]), c.via, num(f[9]));
      if (clause) c.clause = clause;
      // A library rule an entry of `rules:` assigned: the entry is the source.
      const entry = c.via === "uses" && sources?.assigned(module, c.name);
      if (entry) c.clause = entry;
    }
    return c;
  });
}

/** The first clause of a goal node that matched. */
function matchedClause(node: TraceNode | undefined): ClauseRef | undefined {
  return node?.children.find((c) => c.result === "matched" && c.clause)?.clause;
}

export function buildSteps(
  rows: unknown[][],
  plain: PlainSteps,
  byId: Map<number, TraceNode>,
  sources?: ClauseSources,
): LayerStep[] {
  let rule: LayerStep | undefined;
  let taint: LayerStep | undefined;
  let grant: LayerStep | undefined;
  const levels: LayerStep[] = [];
  let found: unknown[][] = [];
  let batch: unknown[][] = [];
  for (const r of rows) {
    switch (r[0]) {
      case "decide_rule":
        rule = {
          step: "decide_rule",
          in: null,
          out: answer(r[2], r[3]),
          changed: false,
          applied: true,
          nodeId: num(r[1]),
          strength: str(r[4]) as Strength,
        };
        break;
      case "cand":
        batch.push(r);
        break;
      case "cands":
        found = batch;
        batch = [];
        break;
      case "level":
        levels.push(levelStep(r, found, sources));
        found = [];
        break;
      case "taint":
        taint = {
          step: "taint",
          in: answer(r[2], r[3]),
          out: answer(r[4], r[5]),
          changed: false,
          applied: true,
          nodeId: num(r[1]),
        };
        break;
      case "grant":
        grant = {
          step: "grant",
          in: answer(r[2], r[3]),
          out: answer(r[4], r[5]),
          changed: false,
          applied: r[6] === "true",
          nodeId: num(r[1]),
        };
        break;
    }
  }
  const [a0, a1, a2] = plain.after;
  const ruleStep = rule ?? {
    step: "decide_rule",
    in: null,
    out: a0,
    changed: false,
    applied: true,
    nodeId: 1,
  };
  const clause = matchedClause(byId.get(ruleStep.nodeId));
  if (clause) ruleStep.clause = clause;
  const team = levels.find((l) => l.level?.module.startsWith("team:"));
  const agent = levels.find((l) => !l.level?.module.startsWith("team:"));
  const none = (
    step: "team" | "agent",
    before: Answer,
    out: Answer = before,
  ): LayerStep => ({
    step,
    in: before,
    out,
    changed: false,
    applied: false,
    nodeId: 1,
  });
  // A level with no row does not exist. With no row at all (the trace was
  // cut off) the two levels are known only together: the agent's step takes
  // the change.
  const teamStep = team ?? none("team", ruleStep.out);
  const agentStep =
    agent ?? none("agent", teamStep.out, levels.length > 0 ? undefined : a1);
  const taintStep = taint ?? {
    step: "taint",
    in: agentStep.out,
    out: a2,
    changed: false,
    applied: true,
    nodeId: 1,
  };
  const grantStep = grant ?? {
    step: "grant",
    in: taintStep.out,
    out: plain.final,
    changed: false,
    applied: false,
    nodeId: 1,
  };
  const steps = [ruleStep, teamStep, agentStep, taintStep, grantStep];
  for (const s of steps) s.changed = s.in !== null && !same(s.in, s.out);
  return steps;
}

function levelStep(
  r: unknown[],
  found: unknown[][],
  sources?: ClauseSources,
): LayerStep {
  const module = str(r[2]);
  const cands = candidates(list(r[12]), found, module, sources);
  const entered = candidates(list(r[13]), []).map(
    (e) =>
      cands.find((c) => c.name === e.name && c.decision === e.decision) ?? e,
  );
  const chosenRow = candidates(list(r[14]), [])[0];
  const chosen = chosenRow
    ? entered.find((c) => c.name === chosenRow.name)
    : undefined;
  const out = answer(r[5], r[6]);
  const loosens = loosenedRule(out.rule);
  const step: LayerStep = {
    step: module.startsWith("team:") ? "team" : "agent",
    in: answer(r[3], r[4]),
    out,
    changed: false,
    applied: r[11] === "true",
    nodeId: num(r[1]),
    level: {
      module,
      candidates: cands,
      entered,
      floor: [str(r[7]) as D, str(r[8]) as D],
      lock: [r[9] === "true", r[10] === "true"],
    },
  };
  if (chosen && step.level) step.level.chosen = chosen;
  if (chosen?.clause) step.clause = chosen.clause;
  if (loosens && step.level) step.level.loosens = loosens;
  return step;
}
