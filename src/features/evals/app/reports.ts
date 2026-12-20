// The reports inbox (ADR 0169, E7): one service every trigger goes through, so a
// report from a person, an outside session, an agent or the daily check meets
// the same noise control. Like findings.ts it takes the store and a few
// injected functions and nothing of the task service: starting an investigation
// and telling a reporter are done by the caller.
import type { Clock } from "../../../ports/clock.ts";
import type { Ids } from "../../../ports/ids.ts";
import {
  type EvalsStore,
  REPORT_KINDS,
  REPORT_SEVERITIES,
  REPORT_VERDICTS,
  type ReportKind,
  type ReportRecord,
  type ReportSeverity,
  type ReportVerdict,
} from "../ports/store.ts";

const text = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

/** Another report on a target within this long starts an investigation. */
export const REPEAT_WINDOW_MS = 7 * 86_400_000;

/** Kinds that start an investigation on their own; the rest wait for a second report or the weekly review. */
export const COSTLY_KINDS: readonly ReportKind[] = [
  "bug",
  "bad-decision",
  "regression",
];

/** What an investigation may cost (ADR 0169 §3). */
export const INVESTIGATION_BUDGET_USD = 3;

const EVAL_TRIAL = "evals:";

/** What a caller says about a report; who it is from is the trigger's to add. */
export type ReportCall = {
  target: string;
  tasks: string[];
  kind: ReportKind;
  what: string;
  expected?: string;
};

export type ReportInput = ReportCall & {
  /** `human`, `system`, `external:<name>` or an agent id. */
  reporter: string;
  /** The dedupe key of a signal. */
  signal?: string;
  /** The task an agent reporter filed it from. */
  fromTask?: string;
  /** Where an agent reporter hears the verdict. */
  replyThread?: string;
};

export type CloseReport = {
  reportId: string;
  verdict: ReportVerdict;
  severity?: ReportSeverity;
  summary: string;
};

type Parsed<T> = { action: T } | { error: string };

export function parseReport(args: Record<string, unknown>): Parsed<ReportCall> {
  const { target, task_ids, kind, what, expected } = args;
  if (!text(target) || !text(what)) {
    return { error: "report_behaviour needs a non-empty 'target' and 'what'" };
  }
  if (!REPORT_KINDS.includes(kind as ReportKind)) {
    return {
      error: `report_behaviour's 'kind' must be one of ${REPORT_KINDS.join(", ")}`,
    };
  }
  if (
    task_ids !== undefined &&
    (!Array.isArray(task_ids) || !task_ids.every(text))
  ) {
    return {
      error:
        "report_behaviour's 'task_ids' must be a list of non-empty task ids",
    };
  }
  if (expected !== undefined && !text(expected)) {
    return {
      error: "report_behaviour's 'expected' must be a non-empty string",
    };
  }
  const tasks = [...new Set((task_ids as string[] | undefined) ?? [])].map(
    (t) => t.trim(),
  );
  return {
    action: {
      target: target.trim(),
      tasks,
      kind: kind as ReportKind,
      what: what.trim(),
      ...(expected !== undefined && { expected: expected.trim() }),
    },
  };
}

export function parseCloseReport(
  args: Record<string, unknown>,
): Parsed<CloseReport> {
  const { report_id, verdict, severity, summary } = args;
  if (!text(report_id) || !text(summary)) {
    return {
      error: "close_report needs a non-empty 'report_id' and 'summary'",
    };
  }
  if (!REPORT_VERDICTS.includes(verdict as ReportVerdict)) {
    return {
      error: `close_report's 'verdict' must be one of ${REPORT_VERDICTS.join(", ")}`,
    };
  }
  if (
    severity !== undefined &&
    !REPORT_SEVERITIES.includes(severity as ReportSeverity)
  ) {
    return {
      error: `close_report's 'severity' must be one of ${REPORT_SEVERITIES.join(", ")}`,
    };
  }
  return {
    action: {
      reportId: report_id.trim(),
      verdict: verdict as ReportVerdict,
      ...(severity !== undefined && { severity: severity as ReportSeverity }),
      summary: summary.trim(),
    },
  };
}

export type ReportDeps = {
  store: Pick<
    EvalsStore,
    | "addReport"
    | "getReport"
    | "reportsSince"
    | "openInvestigation"
    | "relinkStale"
    | "setInvestigation"
    | "closeReports"
    | "taskExists"
    | "rootRequester"
  >;
  ids: Pick<Ids, "uuid">;
  clock: Pick<Clock, "now">;
  /** An agent id or `team:<id>` this server has. */
  knownTarget(target: string): boolean;
  /** Starts the eval-investigate task for a report; the id of the task, or why not. */
  startInvestigation(
    report: ReportRecord,
  ): { taskId: string } | { error: string };
  /** Posts `message` in the thread of the task that asked, waking its agent. */
  deliver(thread: string, message: string): void;
};

export type OpenOutcome = "opened" | "joined" | "investigating";

const iso = (ms: number) => new Date(ms).toISOString();

/** A task of an eval trial: it, or the tree above it, was requested by an eval run. */
function isTrial(deps: Pick<ReportDeps, "store">, taskId: string): boolean {
  return deps.store.rootRequester(taskId)?.startsWith(EVAL_TRIAL) === true;
}

/**
 * Opens a report. In order: an investigation on the target whose task is still
 * running takes it
 * (`joined`); a bug, bad-decision or regression, or the second report on the
 * target within 7 days, starts one (`investigating`; the earlier open reports
 * of that week go with it); any other report stays `open` for the weekly
 * review. When an investigation is due but cannot start the report stays
 * `open` and `startError` says why.
 */
export function openReport(
  deps: ReportDeps,
  input: ReportInput,
):
  | { report: ReportRecord; outcome: OpenOutcome; startError?: string }
  | { error: string } {
  const { store } = deps;
  const { target } = input;
  if (!deps.knownTarget(target)) {
    return { error: `no agent or team ${target}` };
  }
  for (const id of input.tasks) {
    if (!store.taskExists(id)) return { error: `no task ${id}` };
    if (isTrial(deps, id)) {
      return {
        error: `task ${id} belongs to an eval run, which reports refuse`,
      };
    }
  }
  if (input.fromTask !== undefined && isTrial(deps, input.fromTask)) {
    return { error: "a task of an eval run does not report" };
  }

  const now = deps.clock.now();
  const report: ReportRecord = {
    id: `rp_${deps.ids.uuid()}`,
    target,
    tasks: input.tasks,
    kind: input.kind,
    what: input.what,
    expected: input.expected ?? null,
    reporter: input.reporter,
    signal: input.signal ?? null,
    fromTask: input.fromTask ?? null,
    replyThread: input.replyThread ?? null,
    status: "open",
    investigationTask: null,
    verdict: null,
    severity: null,
    summary: null,
    createdAt: iso(now),
    closedAt: null,
  };

  const open = store.openInvestigation(target);
  if (open !== null) {
    store.addReport({
      ...report,
      status: "investigating",
      investigationTask: open,
    });
    return { report: read(deps, report.id), outcome: "joined" };
  }

  const week = store.reportsSince(target, iso(now - REPEAT_WINDOW_MS));
  store.addReport(report);
  if (!COSTLY_KINDS.includes(report.kind) && week.length === 0) {
    return { report, outcome: "opened" };
  }

  const started = deps.startInvestigation(report);
  if ("error" in started) {
    return { report, outcome: "opened", startError: started.error };
  }
  // Reports left under an investigation that ended without a verdict follow the new one.
  store.relinkStale(target, started.taskId);
  const waiting = week.filter((r) => r.status === "open").map((r) => r.id);
  store.setInvestigation([...waiting, report.id], started.taskId);
  return { report: read(deps, report.id), outcome: "investigating" };
}

const read = (deps: Pick<ReportDeps, "store">, id: string): ReportRecord => {
  const report = deps.store.getReport(id);
  if (!report) throw new Error(`report ${id} was just written`);
  return report;
};

/** The verdict as a reporter reads it. */
export function reportClosedMessage(report: ReportRecord): string {
  const severity = report.severity !== null ? ` (${report.severity})` : "";
  return `Report ${report.id} on ${report.target} is closed: ${report.verdict}${severity}. ${report.summary ?? ""}`.trim();
}

/** An agent that filed a report from a task; humans, the system and outside sessions hear another way. */
const hearsByMessage = (r: ReportRecord) =>
  r.replyThread !== null &&
  r.reporter !== "human" &&
  r.reporter !== "system" &&
  !r.reporter.startsWith("external:");

/**
 * Closes the report with a verdict, and every report that shares its
 * investigation; each agent reporter hears the verdict in its thread. A
 * confirmed verdict needs a severity and only it takes one.
 */
export function closeReport(
  deps: Pick<ReportDeps, "store" | "clock" | "deliver">,
  action: CloseReport,
): { closed: string[] } | { error: string } {
  const { store } = deps;
  const own = store.getReport(action.reportId);
  if (!own) return { error: `no report ${action.reportId}` };
  if (own.status === "closed") {
    return { error: `report ${action.reportId} is already closed` };
  }
  if (action.verdict === "confirmed" && action.severity === undefined) {
    return {
      error: "a confirmed verdict needs a severity: low, medium or high",
    };
  }
  if (action.verdict !== "confirmed" && action.severity !== undefined) {
    return { error: "only a confirmed verdict takes a severity" };
  }
  const closed = store.closeReports(action.reportId, {
    verdict: action.verdict,
    severity: action.severity ?? null,
    summary: action.summary,
    closedAt: iso(deps.clock.now()),
  });
  for (const id of closed) {
    const report = store.getReport(id);
    if (report && hearsByMessage(report) && report.replyThread !== null) {
      deps.deliver(report.replyThread, reportClosedMessage(report));
    }
  }
  return { closed };
}

/** A report as the API and `list_reports` show it (docs/guides/evals.md). */
export type ReportView = {
  id: string;
  target: string;
  tasks: string[];
  kind: ReportKind;
  what: string;
  expected: string | null;
  reporter: string;
  status: ReportRecord["status"];
  investigation_task: string | null;
  verdict: null | {
    verdict: ReportVerdict;
    severity: ReportSeverity | null;
    summary: string;
    closed_at: string;
  };
  created_at: string;
};

export function reportView(r: ReportRecord): ReportView {
  return {
    id: r.id,
    target: r.target,
    tasks: r.tasks,
    kind: r.kind,
    what: r.what,
    expected: r.expected,
    reporter: r.reporter,
    status: r.status,
    investigation_task: r.investigationTask,
    verdict:
      r.verdict !== null && r.closedAt !== null
        ? {
            verdict: r.verdict,
            severity: r.severity,
            summary: r.summary ?? "",
            closed_at: r.closedAt,
          }
        : null,
    created_at: r.createdAt,
  };
}
