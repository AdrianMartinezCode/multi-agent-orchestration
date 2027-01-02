// `propose_change` (ADR 0162 §6, E4): one batched call that asks the human once
// for every proposal and case change of a review; case changes alone are allowed
// without asking (ADR 0200), except in a tainted thread. The call is read here,
// `prepare-proposals` checks it before the gate, and only after the gate's allow
// does `propose-changes` record the rows and answer the tasks the turn queues.

import type { FeatureAction } from "../../../../../core/gate/domain/model/action.ts";
import { APPROVED_RULE } from "../../../../../core/gate/domain/model/approved-rule.ts";
import { Task } from "../../../../../core/task/domain/model/task.ts";
import type { FeatureTool } from "../../../../types.ts";
import { ProposeChangesCommand } from "../../../commands/propose-changes/propose-changes.command.ts";
import {
  type CaseChanges,
  caseNamesProblem,
} from "../../../domain/model/case-changes.ts";
import { runsEvals } from "../../../domain/model/eval-role.ts";
import type {
  ProposedChange,
  ProposedTasks,
} from "../../../domain/model/proposal.ts";
import { PrepareProposalsQuery } from "../../../queries/prepare-proposals/prepare-proposals.query.ts";
import { isText } from "./report.args.ts";

export type ProposeChange = {
  kind: "propose_change";
  proposals: ProposedChange[];
  caseChanges?: CaseChanges;
  /** The sorted, distinct owning leads; `prepare` fills it in. */
  leads?: string[];
  /** A hash of the payload, so a grant covers exactly this batch. */
  hash?: string;
};

const proposeOf = (a: FeatureAction) => a as unknown as ProposeChange;
const asFeature = (a: ProposeChange) => a as unknown as FeatureAction;

const isList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length > 0 && v.every(isText);
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The case changes of a call, their names checked as sent: nothing is trimmed. */
function parseCaseChanges(
  value: unknown,
): { caseChanges: CaseChanges } | { error: string } {
  if (!isObject(value) || !isText(value.branch) || !isList(value.files)) {
    return {
      error:
        "propose_change: 'case_changes' needs a non-empty 'branch' and a non-empty list 'files'",
    };
  }
  const { branch, files } = value;
  const problem = caseNamesProblem(branch, files);
  if (problem !== null) return { error: problem };
  return { caseChanges: { branch, files } };
}

/**
 * Reads the tool call; every proposal needs a target, a change, findings and
 * evidence runs. A batch may hold only case changes (ADR 0168 §4): there is no
 * behaviour proposal to back with a run.
 */
export function parseProposeChange(
  args: Record<string, unknown>,
): { action: ProposeChange } | { error: string } {
  const { case_changes } = args;
  const proposals = args.proposals ?? [];
  if (!Array.isArray(proposals)) {
    return { error: "propose_change: 'proposals' must be a list" };
  }
  const hasCases = case_changes !== undefined && case_changes !== null;
  if (proposals.length === 0 && !hasCases) {
    return {
      error:
        "propose_change needs a non-empty list 'proposals' or 'case_changes'",
    };
  }
  const parsed: ProposedChange[] = [];
  for (const [i, p] of proposals.entries()) {
    const at = `proposals[${i}]`;
    if (!isObject(p))
      return { error: `propose_change: ${at} must be an object` };
    if (!isText(p.target) || !isText(p.change)) {
      return {
        error: `propose_change: ${at} needs a non-empty 'target' and 'change'`,
      };
    }
    if (!isList(p.findings)) {
      return {
        error: `propose_change: ${at} needs a non-empty list 'findings' of finding ids`,
      };
    }
    if (!isList(p.evidence_runs)) {
      return {
        error: `propose_change: ${at} needs a non-empty list 'evidence_runs' of run ids`,
      };
    }
    parsed.push({
      target: p.target.trim(),
      change: p.change.trim(),
      findings: p.findings.map((f) => f.trim()),
      evidenceRuns: p.evidence_runs.map((r) => r.trim()),
    });
  }
  let caseChanges: CaseChanges | undefined;
  if (hasCases) {
    const made = parseCaseChanges(case_changes);
    if ("error" in made) return made;
    caseChanges = made.caseChanges;
  }
  return {
    action: {
      kind: "propose_change",
      proposals: parsed,
      ...(caseChanges && { caseChanges }),
    },
  };
}

/** What the model reads of an allowed batch. */
function answer(action: ProposeChange, made: ProposedTasks): string {
  const { proposalIds, ops, landingTask, landingState } = made;
  // The landing task is last in `ops` and is no proposal's.
  const tasks = ops
    .slice(0, proposalIds.length)
    .map((op, i) =>
      op.op === "create"
        ? { proposal: proposalIds[i], task: op.id, lead: op.agent }
        : null,
    );
  let cases = "";
  if (landingTask && action.caseChanges) {
    const { commit, branch, files } = action.caseChanges;
    const over = landingState === "failed" || landingState === "canceled";
    cases = landingState
      ? `; commit ${commit} already has task ${landingTask} for ops (state: ${landingState}), so no second landing task is made${over ? "; these cases need a new commit" : ""}`
      : `; task ${landingTask} for ops lands commit ${commit} of branch ${branch} (${files.length} file(s)) on main; you get no message about it`;
  }
  const next =
    proposalIds.length === 0
      ? "end your turn when you have nothing else to do"
      : "end your turn when you have nothing else to do, the leads' results arrive as messages";
  return proposalIds.length === 0
    ? `${cases.slice(2)}; ${next}`
    : `approved and recorded ${proposalIds.length} proposal(s): ${JSON.stringify(tasks)}${cases}; ${next}`;
}

export const PROPOSE_CHANGE: FeatureTool = {
  name: "propose_change",
  kind: "propose_change",
  description:
    "Propose changes to agents and teams, and the case changes of the designer's branch, in one call. A batch may hold only case_changes: new cases need no evidence run and no approval, except in a thread holding an outside event, which asks first. With a proposal it always waits for the human's approval of exactly this batch. When a call says it waits, end your turn and call it again unchanged once approved. Each approved proposal becomes a task for its owning lead, and case_changes become one task for ops that lands the branch's commit on main, once per commit. In case_changes, 'files' must be exactly what 'branch' changes since origin/main, none a symlink or submodule. The branch is 'agent/' then letters, digits, '_', '@' or '-', at most 120 characters. Each file is below agentbus/agents/<id>/evals/, agentbus/teams/<id>/evals/, agentbus/evals/fixtures/ or agentbus/evals/rubrics/, with only letters, digits, '.', '_' and '-' in each part, at most 200 characters; held-out cases are never proposed.",
  inputSchema: {
    type: "object",
    properties: {
      proposals: {
        type: "array",
        items: {
          type: "object",
          properties: {
            target: { type: "string", description: "An agent id or team:<id>" },
            change: {
              type: "string",
              description: "The change to make, concrete enough to act on",
            },
            findings: {
              type: "array",
              items: { type: "string" },
              description: "Finding ids it answers",
            },
            evidence_runs: {
              type: "array",
              items: { type: "string" },
              description: "Run ids that show the problem",
            },
          },
          required: ["target", "change", "findings", "evidence_runs"],
        },
      },
      case_changes: {
        type: "object",
        properties: {
          branch: { type: "string" },
          files: { type: "array", items: { type: "string" } },
        },
        required: ["branch", "files"],
      },
    },
  },
  offered: (spec) => runsEvals(spec) !== null,
  toAction({ args }) {
    const made = parseProposeChange(args);
    return "error" in made ? made : { action: asFeature(made.action) };
  },
  /** The leads and the payload hash, which the rules match on. */
  term(action) {
    const { leads, hash } = proposeOf(action);
    return ["propose_change", JSON.stringify(leads ?? []), hash ?? ""];
  },
  prepare(action, ctx) {
    const asked = proposeOf(action);
    const batch = ctx.features.evals.findings.prepareProposals.execute(
      new PrepareProposalsQuery(asked.proposals, asked.caseChanges),
    );
    return { action: asFeature({ ...asked, ...batch }) };
  },
  execute(action, ctx, decision, state) {
    const batch = proposeOf(action);
    const parent = Task.idOf(ctx.trigger.thread);
    const made = ctx.features.evals.findings.proposeChanges.execute(
      new ProposeChangesCommand(
        batch,
        {
          requestedBy: ctx.spec.id,
          ...(parent && { parentTaskId: parent }),
          replyThread: ctx.trigger.thread,
          cause: ctx.trigger.id,
        },
        decision.rule === APPROVED_RULE,
        ctx.taskOps.flatMap((op) => (op.op === "create" ? [op.id] : [])),
        state.facts ?? {},
      ),
    );
    ctx.taskOps.push(...made.ops);
    return answer(batch, made);
  },
};
