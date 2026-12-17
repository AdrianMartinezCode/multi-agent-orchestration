import type {
  ClauseRef,
  Explanation,
  LayerStep,
  Trace,
  TraceNode,
} from "../../contract/gate.ts";
import {
  ActionInputError,
  type GateExplainer,
  UnknownGateAgentError,
} from "../../ports/gate-explain.ts";
import { type CommandContext, UsageError } from "./commands.ts";

export type GateContext = CommandContext & {
  /** The gate's engine over this checkout's rules; started on first use. */
  explainer: () => Promise<GateExplainer>;
};

const LABEL: Record<LayerStep["step"], string> = {
  decide_rule: "decide_rule/4",
  team: "team",
  agent: "agent",
  taint: "taint/6",
  grant: "grant",
};

const at = (c: ClauseRef | undefined) => (c ? `  ${c.file}:${c.line}` : "");

/** One line per layer: where the answer came from and where it changed. */
function layers(steps: LayerStep[]): string[] {
  return steps.map((s, i) => {
    const out = `${s.out.decision} ${s.out.rule}`;
    const what =
      i === 0 ? out : s.changed ? `${out} (changed)` : s.applied ? "kept" : "—";
    return `  ${i + 1} ${LABEL[s.step]}: ${what}${at(s.clause)}`;
  });
}

/** The matched path of the proof tree, indented; failed branches are left out. */
function tree(node: TraceNode, depth = 0): string[] {
  if (node.result !== "matched" && depth > 0) return [];
  const mark = node.kind === "cut" ? "!" : node.kind;
  const folded = node.collapsed ? ` (×${node.collapsed.count})` : "";
  const line = `${"  ".repeat(depth + 1)}${mark} ${node.goalAtExit ?? node.goal}${folded}${at(node.clause)}`;
  return [line, ...node.children.flatMap((c) => tree(c, depth + 1))];
}

function print(ctx: CommandContext, trace: Trace, json: boolean, head: string) {
  if (json) return ctx.out(JSON.stringify(trace, null, 2));
  ctx.out(head);
  ctx.out("layers:");
  for (const l of layers(trace.steps)) ctx.out(l);
  if (trace.error) ctx.out(`error: ${trace.error.term}${at(trace.error.at)}`);
  ctx.out("proof (matched path; --json for every branch):");
  for (const l of tree(trace.root)) ctx.out(l);
  if (trace.truncatedAt) ctx.out(`  … truncated at node ${trace.truncatedAt}`);
}

/**
 * `gate explain <agent> '<term>' [--fact f]…` evaluates an action against the
 * current rules, read-only; `gate trace <decision-id>` prints a decision's
 * stored trace (ADR 0149). `--json` prints the contract JSON.
 */
export async function gate(
  ctx: GateContext,
  rest: string[],
  opts: { json: boolean; facts: string[] },
): Promise<void> {
  const [sub, first, second] = rest;
  if (sub === "explain") {
    if (!first || second === undefined || rest.length > 3) {
      throw new UsageError("gate explain needs <agent> '<term>'");
    }
    let result: Explanation;
    try {
      const explainer = await ctx.explainer();
      result = explainer.explain({
        agent: first,
        action: second,
        ...(opts.facts.length > 0 && { facts: opts.facts }),
      });
    } catch (e) {
      if (e instanceof ActionInputError) {
        const where = "column" in e.body ? ` at column ${e.body.column}` : "";
        throw new Error(`${e.body.error}${where}: ${e.body.message}`);
      }
      if (e instanceof UnknownGateAgentError) throw new Error(e.message);
      throw e;
    }
    if (opts.json) return ctx.out(JSON.stringify(result, null, 2));
    return print(
      ctx,
      result.trace,
      false,
      `${result.decision} ${result.rule}  (${first}: ${second})`,
    );
  }
  if (sub === "trace") {
    const id = Number(first);
    if (!first || rest.length > 2 || !Number.isInteger(id) || id < 1) {
      throw new UsageError("gate trace needs <decision-id>");
    }
    const row = ctx.store.gateDecision(id);
    if (!row) throw new Error(`no decision ${id}`);
    const json =
      row.traceId === null ? null : ctx.store.gateTraces.read(row.traceId);
    if (json === null) {
      ctx.out(
        `decision ${id} (${row.decision} ${row.rule}): trace not recorded, ` +
          `or already pruned. 'gate explain' evaluates it against the current rules.`,
      );
      return;
    }
    return print(
      ctx,
      JSON.parse(json) as Trace,
      opts.json,
      `${row.decision} ${row.rule}  (decision ${id}, ${row.agent}: ${row.term ?? row.kind})`,
    );
  }
  throw new UsageError(
    "gate needs explain <agent> '<term>' or trace <decision-id>",
  );
}
