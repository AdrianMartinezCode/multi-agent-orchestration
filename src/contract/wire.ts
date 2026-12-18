// Every type the page (web/src) reads from the server, type-only (ADR 0142).
// The page imports server types only from src/contract/.

export type {
  CatalogView,
  NameKind,
} from "../core/app/models/catalog.ts";
export type {
  GraphEdge,
  GraphNode,
  Subconversation,
  ThreadGraph,
} from "../core/app/queries/graph.ts";
export type { InstanceMetrics } from "../core/app/queries/instance-metrics.ts";
export type {
  LiveEvent,
  LiveEventBody,
  LiveTurn,
} from "../core/domain/events.ts";
export type { TurnMetrics } from "../core/domain/metrics.ts";

import type { MemoryView } from "../features/memory/app/view.ts";

export type { MemoryOverview } from "../features/memory/app/overview.ts";
export type { MemoryTopicView } from "../features/memory/app/view.ts";
export type {
  ClaudeIndexEntry,
  ClaudeNote,
  ClaudeNotes,
} from "../features/memory/ports/claude-notes.ts";

import type { AgentDetails as CoreAgentDetails } from "./views.ts";

/** `GET /api/agents/:id` with the views features add to it (ADR 0132). */
export type AgentDetails = CoreAgentDetails & { memory: MemoryView };

export type {
  SubagentRun,
  SubagentUse,
} from "../core/app/queries/subagents.ts";
// The verification-loop kind's view (ADR 0119).
export type {
  Finding,
  LoopIteration,
  LoopOutcome,
  LoopRunView,
  Verdict,
  VerifierCheck,
} from "../core/app/queries/verification-loop-runs.ts";
export type { VerificationLoopView } from "../core/app/workflows/verification-loop.ts";
export type { TurnStep } from "../core/domain/steps.ts";
export type { Attempt, Envelope } from "../core/domain/types.ts";
export type {
  LoopFile,
  LoopSettings,
} from "../core/domain/workflows/kinds/verification-loop.ts";
// The adaptive kind's plan view (ADR 0120).
export type {
  AdaptiveKindView,
  PlanStepView,
  PlanView,
} from "../features/plans/app/plan-view.ts";
export type { PluginView } from "../features/plugins/app/list.ts";
export type { Approval } from "../ports/store/approval.ts";
export type { AuditEntry } from "../ports/store/audit.ts";
export type { DbTable, TablePage } from "../ports/store/browse.ts";
export type { LogRow } from "../ports/store/log.ts";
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
} from "../ports/store/metrics.ts";
export type { Question } from "../ports/store/question.ts";
export type { StoredMessage } from "../ports/store/queue.ts";
export type { Task, TaskEvent, TaskState } from "../ports/store/task.ts";
export type { ThreadSummary } from "../ports/store/thread.ts";

import type { PluginView as ListedPlugin } from "../features/plugins/app/list.ts";

/** `GET /api/plugins`: the shape of `PluginListingView` in the plugins feature's route. */
export type PluginListing = { plugins: ListedPlugin[] };

export type {
  TeamView,
  WorkflowDetailView as WorkflowDetail,
  WorkflowListingView as WorkflowListing,
  WorkflowRowView as WorkflowRow,
  WorkflowRunView as WorkflowRun,
  WorkflowStepView as WorkflowStep,
} from "./views.ts";
