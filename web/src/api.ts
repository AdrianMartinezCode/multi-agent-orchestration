import type {
  EvalCalibrationRow,
  EvalLabellingSettings,
  EvalLabellingState,
  EvalLabellingView,
  EvalReportView,
  EvalRunsView,
  EvalRunView,
  ScorecardsView,
} from "../../src/contract/evals.ts";
import type {
  ActionError,
  Affected,
  Decision,
  DecisionPage,
  Entity,
  EntitySummary,
  Explanation,
  Mode,
  RulesVersion,
  Trace,
  TraceSettings,
  TraceSettingsView,
} from "../../src/contract/gate.ts";
import type { MemoryChange, MemoryOverview } from "./memory-types.ts";
import { LOG_LIMIT } from "./model.ts";
import type { TaskDetail } from "./tasks.ts";
import type {
  AgentCard,
  AgentDetails,
  Approval,
  CatalogView,
  DbTable,
  InstanceMetrics,
  LogRow,
  MetricsBucket,
  MetricsBy,
  MetricsResult,
  MetricsTurnRow,
  PluginListing,
  Question,
  StoredMessage,
  SubagentRun,
  TablePage,
  Task,
  TeamView,
  ThreadGraph,
  ThreadSummary,
  TurnStep,
  WorkflowDetail,
  WorkflowListing,
} from "./wire.ts";

export class ApiError extends Error {}

/** A trace, or why there is none: the recording mode the decision ran under. */
export type TraceResult = { trace: Trace } | { notRecorded: Mode };

/** The request never reached the server; the message says what that left undone. */
export class Unreachable extends ApiError {}

/** `lost` names what was not done; `kept` when what the human typed is still there. */
type Lost = { lost: string; kept?: boolean };

async function reach(
  path: string,
  init?: RequestInit,
  action?: Lost,
): Promise<Response> {
  try {
    return await fetch(path, init);
  } catch (e) {
    // fetch rejects with a TypeError only when no answer came at all.
    if (!(e instanceof TypeError)) throw e;
    throw new Unreachable(
      action
        ? `${action.lost}: the server cannot be reached.${action.kept ? " Your text is kept." : ""}`
        : "The server cannot be reached.",
    );
  }
}

async function call<T>(
  path: string,
  init?: RequestInit,
  action?: Lost,
): Promise<T> {
  const res = await reach(
    path,
    {
      ...init,
      headers: { "content-type": "application/json", ...init?.headers },
    },
    action,
  );
  if (res.status === 401) {
    throw new ApiError(
      "not signed in: open the URL printed by `pnpm cli serve`",
    );
  }
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new ApiError(data.error ?? res.statusText);
  return data;
}

/** Typed client for the server's API; the cookie set by the startup URL authenticates. */
export const api = {
  agents: () => call<AgentCard[]>("/api/agents"),
  teams: () => call<TeamView[]>("/api/teams"),
  plugins: () => call<PluginListing>("/api/plugins"),
  workflows: () => call<WorkflowListing>("/api/workflows"),
  workflow: (name: string) =>
    call<WorkflowDetail>(`/api/workflows/${encodeURIComponent(name)}`),
  models: () => call<CatalogView>("/api/models"),
  /** Every project's notes by agent, with the human's Claude Code notes (ADR 0151). */
  memory: () => call<MemoryOverview>("/api/memory"),
  /** Changes outside sessions proposed to notes, waiting for the human (ADR 0169). */
  memoryChanges: () =>
    call<MemoryChange[]>("/api/memory/changes?status=pending"),
  /** The human's Confirm: applies exactly that change, once. */
  confirmMemoryChange: (id: string) =>
    call<MemoryChange>(
      `/api/memory/changes/${encodeURIComponent(id)}/confirm`,
      { method: "POST", body: "{}" },
      { lost: "Change not confirmed" },
    ),
  rejectMemoryChange: (id: string, reason?: string) =>
    call<MemoryChange>(
      `/api/memory/changes/${encodeURIComponent(id)}/reject`,
      { method: "POST", body: JSON.stringify(reason ? { reason } : {}) },
      { lost: "Change not rejected", kept: !!reason },
    ),
  agent: (id: string) =>
    call<AgentDetails>(`/api/agents/${encodeURIComponent(id)}`),
  /** The steps of one turn of an agent; the page asks when the turn is opened. */
  turnSteps: (id: string, messageId: string) =>
    call<TurnStep[]>(
      `/api/agents/${encodeURIComponent(id)}/turns/${encodeURIComponent(messageId)}/steps`,
    ),
  /** Scorecards of one target or of every agent and team (ADR 0162); `since` is `28d` or a date. */
  evalScorecards: (
    q: { target?: string | undefined; since?: string | undefined } = {},
  ) =>
    call<ScorecardsView>(
      `/api/evals/scorecards${(() => {
        const s = new URLSearchParams({
          ...(q.target && { target: q.target }),
          ...(q.since && { since: q.since }),
        }).toString();
        return s && `?${s}`;
      })()}`,
    ),
  /** Suite runs, newest first, of one target or of all (ADR 0162 §2). */
  evalRuns: (target?: string) =>
    call<EvalRunsView>(
      `/api/evals/runs${target ? `?${new URLSearchParams({ target })}` : ""}`,
    ),
  /** One run as cases by trials. */
  evalRun: (id: string) =>
    call<EvalRunView>(`/api/evals/runs/${encodeURIComponent(id)}`),
  /** Every judged item with its labelling state, the counts and the settings. */
  evalLabelling: (
    q: {
      state?: EvalLabellingState | undefined;
      rubric?: string | undefined;
      limit?: number;
      offset?: number;
    } = {},
  ) => {
    const s = new URLSearchParams({
      ...(q.state && { state: q.state }),
      ...(q.rubric && { rubric: q.rubric }),
      ...(q.limit !== undefined && { limit: String(q.limit) }),
      ...(q.offset && { offset: String(q.offset) }),
    }).toString();
    return call<EvalLabellingView>(`/api/evals/labelling${s && `?${s}`}`);
  },
  /** Changes the settings given; the answer is what they are now. */
  putLabellingSettings: (patch: Partial<EvalLabellingSettings>) =>
    call<EvalLabellingSettings>(
      "/api/evals/labelling/settings",
      { method: "PUT", body: JSON.stringify(patch) },
      { lost: "Setting not saved" },
    ),
  /** How far each judge (rubric version and model) agrees with the dev labels. */
  evalCalibration: (rubric?: string) =>
    call<EvalCalibrationRow[]>(
      `/api/evals/calibration${rubric ? `?${new URLSearchParams({ rubric })}` : ""}`,
    ),
  /** Behaviour reports, newest first, up to 50 (ADR 0173); `target` is an agent id or `team:<id>`. */
  evalReports: (target?: string) =>
    call<{ reports: EvalReportView[] }>(
      `/api/evals/reports${target ? `?${new URLSearchParams({ target })}` : ""}`,
    ),
  /** The human files a report; `warning` says an investigation was due and did not start. */
  evalReport: (r: {
    target: string;
    kind: string;
    what: string;
    expected?: string;
    task_ids?: string[];
  }) =>
    call<{
      report: EvalReportView;
      outcome: "opened" | "joined" | "investigating";
      warning?: string;
    }>(
      "/api/evals/reports",
      { method: "POST", body: JSON.stringify(r) },
      { lost: "Report not sent", kept: true },
    ),
  /** The human's label of a judged task; `keepalive` lets it outlive the page. */
  evalLabel: (
    l: {
      taskId: string;
      rubric: string;
      verdict: "pass" | "fail";
    },
    keepalive = false,
  ) =>
    call<{ split: string }>(
      "/api/evals/labels",
      {
        method: "POST",
        ...(keepalive && { keepalive }),
        body: JSON.stringify({
          task_id: l.taskId,
          rubric: l.rubric,
          verdict: l.verdict,
        }),
      },
      { lost: "Label not saved" },
    ),
  /** The newest rows of all threads; with a thread, every row of that one. */
  log: (thread?: string) =>
    call<LogRow[]>(
      thread === undefined
        ? `/api/log?limit=${LOG_LIMIT}`
        : `/api/log?thread=${encodeURIComponent(thread)}&limit=${Number.MAX_SAFE_INTEGER}`,
    ),
  approvals: () => call<Approval[]>("/api/approvals"),
  questions: () => call<Question[]>("/api/questions"),
  answer: (id: string, answer: { choices?: string[]; text?: string }) =>
    call<Question>(
      `/api/questions/${encodeURIComponent(id)}`,
      { method: "POST", body: JSON.stringify(answer) },
      { lost: "Answer not sent", kept: !!answer.text },
    ),
  /** The human confirms the answer an outside session relayed (ADR 0144). */
  confirmQuestion: (id: string, proposedAt: string) =>
    call<Question>(
      `/api/questions/${encodeURIComponent(id)}/confirm`,
      { method: "POST", body: JSON.stringify({ proposedAt }) },
      { lost: "Confirmation not sent" },
    ),
  post: (msg: { to: string; body: string; thread?: string }) =>
    call<{ id: string; thread: string }>(
      "/api/messages",
      { method: "POST", body: JSON.stringify(msg) },
      { lost: "Message not sent", kept: true },
    ),
  tables: () => call<{ name: DbTable; rows: number }[]>("/api/db"),
  table: (name: DbTable, before: number | null) =>
    call<TablePage>(
      `/api/db/${name}?limit=50${before === null ? "" : `&before=${before}`}`,
    ),
  tasks: () => call<Task[]>("/api/tasks"),
  task: (id: string) =>
    call<TaskDetail>(`/api/tasks/${encodeURIComponent(id)}`),
  createTask: (agent: string, input: string) =>
    call<Task>(
      "/api/tasks",
      { method: "POST", body: JSON.stringify({ agent, input }) },
      { lost: "Task not created", kept: true },
    ),
  /** `asked` names the question answered; the server refuses an older one. */
  replyTask: (id: string, message: string, asked?: number) =>
    call<Task>(
      `/api/tasks/${encodeURIComponent(id)}/reply`,
      { method: "POST", body: JSON.stringify({ message, asked }) },
      { lost: "Answer not sent", kept: true },
    ),
  cancelTask: (id: string) =>
    call<Task>(
      `/api/tasks/${encodeURIComponent(id)}/cancel`,
      { method: "POST" },
      { lost: "Task not cancelled" },
    ),
  threads: () => call<ThreadSummary[]>("/api/threads"),
  graph: (thread: string) =>
    call<ThreadGraph>(`/api/threads/${encodeURIComponent(thread)}/graph`),
  conversation: (thread: string, a: string, b: string) =>
    call<StoredMessage[]>(
      `/api/threads/${encodeURIComponent(thread)}/messages?${new URLSearchParams({ a, b })}`,
    ),
  cancelThread: (thread: string) =>
    call<{ messageIds: string[]; stopped: number }>(
      `/api/threads/${encodeURIComponent(thread)}/cancel`,
      { method: "POST" },
      { lost: "Thread not stopped" },
    ),
  threadMetrics: (thread: string) =>
    call<InstanceMetrics[]>(
      `/api/threads/${encodeURIComponent(thread)}/metrics`,
    ),
  /**
   * Cost, turns, failures, attempts, tokens and time rolled up (redesign step
   * 11). `scope` is `all`, `thread:<id>`, `agent:<id>` or `task:<id>`; `since`
   * is `1h`, `24h`, `7d`, `30d` or an ISO time.
   */
  metrics: (q: {
    by: MetricsBy;
    scope?: string;
    since?: string;
    /** Also asks for `series`, `failures` and `budgets` (step 12). */
    bucket?: MetricsBucket;
  }) =>
    call<MetricsResult>(
      `/api/metrics?${new URLSearchParams({
        by: q.by,
        ...(q.scope !== undefined && { scope: q.scope }),
        ...(q.since !== undefined && { since: q.since }),
        ...(q.bucket !== undefined && { bucket: q.bucket }),
      })}`,
    ),
  /** Per-turn rows of an agent or thread, newest first (default 50). */
  metricsTurns: (q: {
    agent?: string;
    thread?: string;
    since?: string;
    limit?: number;
  }) => {
    const query = new URLSearchParams({
      ...(q.agent !== undefined && { agent: q.agent }),
      ...(q.thread !== undefined && { thread: q.thread }),
      ...(q.since !== undefined && { since: q.since }),
      ...(q.limit !== undefined && { limit: String(q.limit) }),
    }).toString();
    return call<{ rows: MetricsTurnRow[] }>(
      `/api/metrics/turns${query && `?${query}`}`,
    );
  },
  subagentRuns: (thread: string, agent: string, type: string) =>
    call<SubagentRun[]>(
      `/api/threads/${encodeURIComponent(thread)}/subagents?${new URLSearchParams({ agent, type })}`,
    ),
  /** Gate decisions, newest first (ADR 0153); `decision` is a comma list. */
  gateDecisions: (q: {
    agent?: string;
    decision?: string;
    rule?: string;
    before?: number;
  }) =>
    call<DecisionPage>(
      `/api/gate/decisions?${new URLSearchParams({
        limit: "50",
        ...(q.agent && { agent: q.agent }),
        ...(q.decision && { decision: q.decision }),
        ...(q.rule && { rule: q.rule }),
        ...(q.before !== undefined && { before: String(q.before) }),
      })}`,
    ),
  gateDecision: (id: number) => call<Decision>(`/api/gate/decisions/${id}`),
  /** The recorded trace, or the mode the decision ran under when none was kept. */
  gateTrace: async (id: number): Promise<TraceResult> => {
    const res = await reach(`/api/gate/decisions/${id}/trace`);
    const data = (await res.json()) as Trace & {
      error?: string;
      recordingMode?: Mode;
    };
    if (res.status === 404 && data.error === "not_recorded") {
      return { notRecorded: data.recordingMode ?? "non_allow" };
    }
    if (!res.ok) throw new ApiError(data.error ?? res.statusText);
    return { trace: data };
  },
  gateReevaluate: (id: number) =>
    call<Explanation>(
      `/api/gate/decisions/${id}/reevaluate`,
      { method: "POST", body: "{}" },
      { lost: "Not re-evaluated" },
    ),
  /** What if: 400 syntax and action errors come back as `error`, not thrown. */
  gateExplain: async (body: {
    agent: string;
    action: string;
    facts?: string[];
  }): Promise<{ explanation: Explanation } | { error: ActionError }> => {
    const res = await reach(
      "/api/gate/explain",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      { lost: "Not explained", kept: true },
    );
    const data = (await res.json()) as Explanation & ActionError;
    if (res.status === 400 && data.error) return { error: data };
    if (!res.ok) throw new ApiError(data.error ?? res.statusText);
    return { explanation: data };
  },
  gateRules: () =>
    call<{ version: RulesVersion; entities: EntitySummary[] }>(
      "/api/gate/rules",
    ),
  gateRule: (entity: string) =>
    call<Entity>(`/api/gate/rules/${encodeURIComponent(entity)}`),
  gateAffected: (rule: string) =>
    call<Affected>(`/api/gate/rules/affected?${new URLSearchParams({ rule })}`),
  gateSettings: () => call<TraceSettingsView>("/api/settings/gate-traces"),
  putGateSettings: (s: TraceSettings) =>
    call<TraceSettings>(
      "/api/settings/gate-traces",
      { method: "PUT", body: JSON.stringify(s) },
      { lost: "Setting not saved" },
    ),
  decide: (id: string, approve: boolean, reason?: string) =>
    call<Approval>(
      `/api/approvals/${encodeURIComponent(id)}`,
      {
        method: "POST",
        body: JSON.stringify({
          approve,
          ...(reason !== undefined && { reason }),
        }),
      },
      {
        lost: `${approve ? "Approval" : "Rejection"} not sent`,
        kept: !!reason,
      },
    ),
};
