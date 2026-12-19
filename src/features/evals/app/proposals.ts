// `propose_change` (ADR 0162 §6, E4): one batched call that asks the human
// once for every proposal and case change of a review. The call is parsed, its
// owning leads and payload hash are worked out before the gate, and only after
// the grant does `executeProposals` record the rows and make the tasks.
import { createHash } from "node:crypto";
import type { TaskOp } from "../../../core/app/tasks.ts";
import type { Clock } from "../../../ports/clock.ts";
import type { Ids } from "../../../ports/ids.ts";
import type { Caller } from "../../../ports/store/task.ts";
import type { EvalsStore } from "../ports/store.ts";

/** Who owns a target nobody leads: the ops agent. */
export const FALLBACK_LEAD = "ops";

export type Proposal = {
  /** An agent id or `team:<id>`. */
  target: string;
  change: string;
  /** Finding ids it answers. */
  findings: string[];
  /** Run ids that show the problem; the first is the proposal's `before_run`. */
  evidenceRuns: string[];
  /** The target's owning lead; `prepare` fills it in. */
  lead?: string;
};

/** The designer's case changes: the branch that holds them and the files it changed. */
export type CaseChanges = { branch: string; files: string[] };

export type ProposeChange = {
  kind: "propose_change";
  proposals: Proposal[];
  caseChanges?: CaseChanges;
  /** The sorted, distinct owning leads; `prepare` fills it in. */
  leads?: string[];
  /** A hash of the payload, so a grant covers exactly this batch. */
  hash?: string;
};

type TeamLike = { id: string; lead: string; members: readonly string[] };

const TEAM_PREFIX = "team:";

/**
 * The lead who owns a change to `target`: the lead of the team the agent is in,
 * the lead of `team:<id>`, or `ops` for an agent in no team. Null for a team
 * that does not exist.
 */
export function owningLead(
  teams: readonly TeamLike[],
  target: string,
): string | null {
  if (target.startsWith(TEAM_PREFIX)) {
    const id = target.slice(TEAM_PREFIX.length);
    return teams.find((t) => t.id === id)?.lead ?? null;
  }
  return teams.find((t) => t.members.includes(target))?.lead ?? FALLBACK_LEAD;
}

const text = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";
const list = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length > 0 && v.every(text);
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Whether a case file path points into the held-out cases, which no proposal names (ADR 0167). */
const heldOutPath = (file: string) =>
  file
    .split("/")
    .some((part) => part === "evals-holdout" || part === "holdout");

/**
 * Parses the tool call; every proposal needs a target, a change, findings and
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
  const parsed: Proposal[] = [];
  for (const [i, p] of proposals.entries()) {
    const at = `proposals[${i}]`;
    if (!isObject(p))
      return { error: `propose_change: ${at} must be an object` };
    if (!text(p.target) || !text(p.change)) {
      return {
        error: `propose_change: ${at} needs a non-empty 'target' and 'change'`,
      };
    }
    if (!list(p.findings)) {
      return {
        error: `propose_change: ${at} needs a non-empty list 'findings' of finding ids`,
      };
    }
    if (!list(p.evidence_runs)) {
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
    if (
      !isObject(case_changes) ||
      !text(case_changes.branch) ||
      !list(case_changes.files)
    ) {
      return {
        error:
          "propose_change: 'case_changes' needs a non-empty 'branch' and a non-empty list 'files'",
      };
    }
    const files = case_changes.files.map((f) => f.trim());
    const held = files.find(heldOutPath);
    if (held !== undefined) {
      return {
        error: `propose_change: '${held}' is in a held-out folder; held-out cases are never proposed`,
      };
    }
    caseChanges = { branch: case_changes.branch.trim(), files };
  }
  return {
    action: {
      kind: "propose_change",
      proposals: parsed,
      ...(caseChanges && { caseChanges }),
    },
  };
}

/**
 * Checks each target and evidence run and adds what the gate needs: every
 * proposal's owning lead, the sorted distinct leads and a hash of the payload.
 */
export function prepareProposeChange(
  action: ProposeChange,
  known: {
    teams: readonly TeamLike[];
    hasAgent: (id: string) => boolean;
    runExists: (id: string) => boolean;
  },
): { action: ProposeChange } | { error: string } {
  const proposals: Proposal[] = [];
  for (const p of action.proposals) {
    const lead = owningLead(known.teams, p.target);
    const exists = p.target.startsWith(TEAM_PREFIX)
      ? lead !== null
      : known.hasAgent(p.target);
    if (!exists || lead === null) {
      return { error: `no agent or team '${p.target}'` };
    }
    const missing = p.evidenceRuns.find((r) => !known.runExists(r));
    if (missing !== undefined) return { error: `no run ${missing}` };
    proposals.push({ ...p, lead });
  }
  const leads = [...new Set(proposals.map((p) => p.lead as string))].sort();
  const hash = createHash("sha256")
    .update(
      JSON.stringify({ proposals, caseChanges: action.caseChanges ?? null }),
    )
    .digest("hex")
    .slice(0, 16);
  return { action: { ...action, proposals, leads, hash } };
}

/** The action as the Prolog list the rules match on: the leads and the payload hash. */
export const proposeTerm = (action: ProposeChange): string[] => [
  "propose_change",
  JSON.stringify(action.leads ?? []),
  action.hash ?? "",
];

/** The task a proposal's owning lead gets. */
const taskInput = (id: string, p: Proposal): string =>
  [
    `The evals team proposes a change to ${p.target} (proposal ${id}), approved by the human:`,
    "",
    p.change,
    "",
    `Findings: ${p.findings.join(", ")}`,
    `Evidence runs: ${p.evidenceRuns.join(", ")}`,
  ].join("\n");

/**
 * After the grant: records each proposal as `approved` and makes the task for
 * its owning lead. Returns the task ops for the turn to queue; nothing is
 * written when a proposal has no lead, that is, was never prepared.
 */
export function executeProposals(
  deps: {
    store: Pick<EvalsStore, "addProposal">;
    ids: Pick<Ids, "uuid" | "taskId">;
    clock: Pick<Clock, "now">;
  },
  action: ProposeChange,
  base: {
    requestedBy: Caller;
    parentTaskId?: string;
    replyThread?: string;
    cause?: string;
  },
  /** The budget cap of a new task for this agent, as `executeTask` works it out. */
  budgetFor: (agent: string) => number | undefined = () => undefined,
): { proposalIds: string[]; ops: TaskOp[] } {
  if (
    action.hash === undefined ||
    action.proposals.some((p) => p.lead === undefined)
  ) {
    throw new Error(
      "propose_change was not prepared: no hash or a proposal has no lead",
    );
  }
  const now = new Date(deps.clock.now()).toISOString();
  const proposalIds: string[] = [];
  const ops: TaskOp[] = [];
  for (const p of action.proposals) {
    const lead = p.lead as string;
    const id = deps.ids.uuid();
    const taskId = deps.ids.taskId();
    deps.store.addProposal({
      id,
      target: p.target,
      findings: p.findings,
      change: p.change,
      evidence: p.evidenceRuns,
      status: "approved",
      taskId,
      beforeRun: p.evidenceRuns[0] ?? null,
      afterRun: null,
      outcome: null,
      createdAt: now,
      updatedAt: now,
    });
    const budgetUsd = budgetFor(lead);
    ops.push({
      op: "create",
      id: taskId,
      agent: lead,
      input: taskInput(id, p),
      ...base,
      ...(budgetUsd !== undefined && { budgetUsd }),
    });
    proposalIds.push(id);
  }
  return { proposalIds, ops };
}
