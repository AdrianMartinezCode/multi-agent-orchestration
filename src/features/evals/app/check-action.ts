// The gate's view of a case's `run:` command (ADR 0162 §4): the action
// `eval_check(Target, Cmd)`, made by the suite runner as the caller `evals:<run>`.
// It is registered as a feature action so the gate can name it, and offered to
// no agent: an agent that names it is denied by `eval_check/2` (rules/features/evals.pl).
import type { FeatureAction, FeatureTool } from "../../types.ts";

export type EvalCheck = {
  kind: "eval_check";
  /** The agent or `team:<id>` under test. */
  target: string;
  /** The command, with its whitespace squashed. */
  command: string;
};

/** The action for `command`, whitespace squashed the way the Bash rules read it. */
export function evalCheckAction(target: string, command: string) {
  const squashed = command.trim().replace(/\s+/g, " ");
  return {
    kind: "eval_check",
    target,
    command: squashed,
  } as unknown as FeatureAction;
}

const asCheck = (a: FeatureAction) => a as unknown as EvalCheck;

export const EVAL_CHECK: FeatureTool = {
  name: "eval_check",
  kind: "eval_check",
  description: "Run a case's command in a trial workspace (suite runner only).",
  inputSchema: { type: "object", properties: {} },
  offered: () => false,
  toAction: () => ({ error: "eval_check is not a tool agents may call" }),
  term: (action) => [
    "eval_check",
    asCheck(action).target,
    asCheck(action).command,
  ],
  execute: () => "",
};

export const EVALS_TOOLS: FeatureTool[] = [EVAL_CHECK];
