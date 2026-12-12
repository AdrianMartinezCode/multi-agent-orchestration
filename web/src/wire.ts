// The JSON the server sends, typed by the server's own types (type-only imports).

export type {
  CatalogView,
  NameKind,
} from "../../src/core/app/models/catalog.ts";
export type {
  GraphEdge,
  GraphNode,
  Subconversation,
  ThreadGraph,
} from "../../src/core/app/queries/graph.ts";
export type { InstanceMetrics } from "../../src/core/app/queries/instance-metrics.ts";
export type {
  LiveEvent,
  LiveEventBody,
  LiveTurn,
} from "../../src/core/domain/events.ts";
export type { TurnMetrics } from "../../src/core/domain/metrics.ts";

import type { AgentDetails as CoreAgentDetails } from "../../src/adapters/http/agent-route.ts";
import type { MemoryView } from "../../src/features/memory/app/view.ts";

/** `GET /api/agents/:id` with the views features add to it (ADR 0132). */
export type AgentDetails = CoreAgentDetails & { memory: MemoryView };
export type { TeamView } from "../../src/adapters/http/teams-route.ts";
export type {
  SubagentRun,
  SubagentUse,
} from "../../src/core/app/queries/subagents.ts";
export type { TurnStep } from "../../src/core/domain/steps.ts";
export type { Attempt, Envelope } from "../../src/core/domain/types.ts";
export type {
  WorkflowDetailView as WorkflowDetail,
  WorkflowListingView as WorkflowListing,
  WorkflowRowView as WorkflowRow,
  WorkflowRunView as WorkflowRun,
  WorkflowStepView as WorkflowStep,
} from "../../src/features/workflows/adapters/route.ts";
export type { Approval } from "../../src/ports/store/approval.ts";
export type { AuditEntry } from "../../src/ports/store/audit.ts";
export type { DbTable, TablePage } from "../../src/ports/store/browse.ts";
export type { LogRow } from "../../src/ports/store/log.ts";
export type {
  BudgetRow,
  FailureRow,
  MetricsBucket,
  MetricsBy,
  MetricsCells,
  MetricsResult,
  MetricsRow,
  MetricsTurnRow,
  SeriesPoint,
} from "../../src/ports/store/metrics.ts";
export type { Question } from "../../src/ports/store/question.ts";
export type { StoredMessage } from "../../src/ports/store/queue.ts";
export type { Task, TaskEvent, TaskState } from "../../src/ports/store/task.ts";
export type { ThreadSummary } from "../../src/ports/store/thread.ts";

/** One entry of `GET /api/agents`. */
export type AgentCard = {
  id: string;
  name?: string;
  route?: "provider" | "claude-code";
  model?: string;
  /** What `model` names, for provider agents (ADR 0062). */
  modelKind?: "model" | "chain" | "router" | "inline";
  /** The team this agent is in, and its role there (ADR 0096). */
  team?: string;
  teamRole?: "lead" | "member";
  /** Workflows the agent reads, with the steps that name it; absent when none does (ADR 0115). */
  workflows?: { name: string; steps: string[] }[];
  canMessage?: string[];
  reaches?: string[];
  /** `accepts_tasks_from` as written: ids, `*`, `external:*` (ADR 0065). */
  acceptsTasksFrom?: string[];
  /** Agents the gate lets this one hand a task to (ADR 0104). */
  handsTasksTo?: string[];
  state: "idle" | "thinking" | "waiting" | "error";
  /** Turns of this agent running now (ADR 0050). */
  running?: number;
  pending: number;
  queued: number;
  /** Set when the agent's `agent.md` does not load. */
  error?: string;
};
