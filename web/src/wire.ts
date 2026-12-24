// The JSON the server sends, typed by the server's own types (type-only imports).

export type {
  AgentDetails,
  Approval,
  Attempt,
  AuditEntry,
  BudgetRow,
  CatalogView,
  ClaudeIndexEntry,
  ClaudeNote,
  ClaudeNotes,
  DbTable,
  Envelope,
  FailureRow,
  GraphEdge,
  GraphNode,
  InstanceMetrics,
  LiveEvent,
  LiveEventBody,
  LiveTurn,
  LogRow,
  MemoryOverview,
  MemoryTopicView,
  MetricsBucket,
  MetricsBy,
  MetricsCells,
  MetricsResult,
  MetricsRow,
  MetricsTurnRow,
  NameKind,
  PluginListing,
  PluginView,
  Question,
  SeriesPoint,
  StoredMessage,
  SubagentRun,
  SubagentUse,
  Subconversation,
  TablePage,
  Task,
  TaskEvent,
  TaskState,
  TeamView,
  ThreadGraph,
  ThreadSummary,
  TurnMetrics,
  TurnStep,
  WorkflowDetail,
  WorkflowListing,
  WorkflowRow,
  WorkflowRun,
  WorkflowStep,
} from "../../src/contract/wire.ts";

/** One entry of `GET /api/agents`. */
export type AgentCard = {
  id: string;
  /** The plugin the agent comes from (ADR 0154); absent for core's. */
  plugin?: string;
  name?: string;
  route?: "provider" | "claude-code" | "antigravity";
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
