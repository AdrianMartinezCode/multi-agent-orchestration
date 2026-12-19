// The evals team's small writes and reads over the store (ADR 0162 §6, E4):
// `record_finding`, `list_findings` and `conclude_run`. Each tool call is parsed
// into an action, then run by a function that takes the store and nothing else
// of the stack, so a test needs no chain.
import type { Clock } from "../../../ports/clock.ts";
import type { Ids } from "../../../ports/ids.ts";
import type { EvalsStore, FindingRecord } from "../ports/store.ts";

const text = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

/** Findings listed at most this many at a time unless the call asks for fewer. */
export const DEFAULT_FINDINGS_LIMIT = 20;

export type RecordFinding = {
  kind: "record_finding";
  taskId: string;
  target: string;
  label: string;
  note?: string;
};

export type ListFindings = {
  kind: "eval_read";
  op: "findings";
  target?: string;
  label?: string;
  /** An ISO time, or `<n>d`; the tool turns it into an ISO time before the query. */
  since?: string;
  limit?: number;
};

export type ConcludeRun = {
  kind: "conclude_run";
  runId: string;
  conclusions: string;
  proposalId?: string;
  outcome?: "confirmed" | "refuted";
};

type Parsed<T> = { action: T } | { error: string };

export function parseRecordFinding(
  args: Record<string, unknown>,
): Parsed<RecordFinding> {
  const { task_id, target, label, note } = args;
  if (!text(task_id) || !text(target) || !text(label)) {
    return {
      error: "record_finding needs a non-empty 'task_id', 'target' and 'label'",
    };
  }
  if (note !== undefined && !text(note)) {
    return { error: "record_finding's 'note' must be a non-empty string" };
  }
  return {
    action: {
      kind: "record_finding",
      taskId: task_id.trim(),
      target: target.trim(),
      label: label.trim(),
      ...(note !== undefined && { note: note.trim() }),
    },
  };
}

export function parseListFindings(
  args: Record<string, unknown>,
): Parsed<ListFindings> {
  const { target, label, since, limit } = args;
  for (const [name, v] of [
    ["target", target],
    ["label", label],
    ["since", since],
  ] as const) {
    if (v !== undefined && !text(v)) {
      return { error: `list_findings' '${name}' must be a non-empty string` };
    }
  }
  if (
    limit !== undefined &&
    (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1)
  ) {
    return { error: "list_findings' 'limit' must be a whole number from 1" };
  }
  return {
    action: {
      kind: "eval_read",
      op: "findings",
      ...(target !== undefined && { target: (target as string).trim() }),
      ...(label !== undefined && { label: (label as string).trim() }),
      ...(since !== undefined && { since: (since as string).trim() }),
      ...(limit !== undefined && { limit: limit as number }),
    },
  };
}

export function parseConcludeRun(
  args: Record<string, unknown>,
): Parsed<ConcludeRun> {
  const { run_id, conclusions, proposal_id, outcome } = args;
  if (!text(run_id) || !text(conclusions)) {
    return {
      error: "conclude_run needs a non-empty 'run_id' and 'conclusions'",
    };
  }
  if (proposal_id !== undefined && !text(proposal_id)) {
    return { error: "conclude_run's 'proposal_id' must be a non-empty string" };
  }
  if (
    outcome !== undefined &&
    outcome !== "confirmed" &&
    outcome !== "refuted"
  ) {
    return { error: "conclude_run's 'outcome' must be confirmed or refuted" };
  }
  if ((proposal_id === undefined) !== (outcome === undefined)) {
    return {
      error:
        "conclude_run needs 'proposal_id' and 'outcome' together, or neither",
    };
  }
  return {
    action: {
      kind: "conclude_run",
      runId: run_id.trim(),
      conclusions: conclusions.trim(),
      ...(proposal_id !== undefined && {
        proposalId: (proposal_id as string).trim(),
      }),
      ...(outcome !== undefined && { outcome }),
    },
  };
}

/** Writes one finding by `by`; the task must exist. Answers with the finding's id. */
export function recordFinding(
  deps: {
    store: Pick<EvalsStore, "addFinding" | "taskExists">;
    ids: Pick<Ids, "uuid">;
    clock: Pick<Clock, "now">;
  },
  by: string,
  action: RecordFinding,
): { id: string } | { error: string } {
  if (!deps.store.taskExists(action.taskId)) {
    return { error: `no task ${action.taskId}` };
  }
  const id = deps.ids.uuid();
  deps.store.addFinding({
    id,
    taskId: action.taskId,
    target: action.target,
    label: action.label,
    note: action.note ?? null,
    by,
    at: new Date(deps.clock.now()).toISOString(),
  });
  return { id };
}

/** Findings, newest first, as the action filters them. */
export function listFindings(
  deps: { store: Pick<EvalsStore, "findings"> },
  action: ListFindings,
): FindingRecord[] {
  return deps.store.findings({
    ...(action.target !== undefined && { target: action.target }),
    ...(action.label !== undefined && { label: action.label }),
    ...(action.since !== undefined && { since: action.since }),
    limit: action.limit ?? DEFAULT_FINDINGS_LIMIT,
  });
}

/**
 * Writes the run's conclusions; with a proposal it also records the outcome:
 * the status, this run as its `after_run` and the conclusions as the text.
 * Nothing is written when the run or the proposal is missing.
 */
export function concludeRun(
  deps: {
    store: Pick<
      EvalsStore,
      "getRun" | "setConclusions" | "getProposal" | "setProposalOutcome"
    >;
    clock: Pick<Clock, "now">;
  },
  action: ConcludeRun,
): { runId: string; proposalId?: string; status?: string } | { error: string } {
  const { store } = deps;
  if (!store.getRun(action.runId)) return { error: `no run ${action.runId}` };
  if (
    action.proposalId !== undefined &&
    !store.getProposal(action.proposalId)
  ) {
    return { error: `no proposal ${action.proposalId}` };
  }
  store.setConclusions(action.runId, action.conclusions);
  if (action.proposalId === undefined || action.outcome === undefined) {
    return { runId: action.runId };
  }
  store.setProposalOutcome(action.proposalId, {
    status: action.outcome,
    afterRun: action.runId,
    outcome: action.conclusions,
    updatedAt: new Date(deps.clock.now()).toISOString(),
  });
  return {
    runId: action.runId,
    proposalId: action.proposalId,
    status: action.outcome,
  };
}
