import type { FeatureUseCases } from "../../../features/types.ts";
import type { AgentTool } from "../../agent/domain/model/agent-code.ts";
import type { AgentSpec } from "../../agent/domain/model/agent-spec.ts";
import type { AgentFolderReader } from "../../agent/ports/out/agent-folder.reader.ts";
import type { CapabilitySession } from "../../agent/ports/out/capability.gateway.ts";
import type { AuditEntry } from "../../gate/domain/model/audit-entry.ts";
import type { ThreadContext } from "../../gate/domain/model/gate-input.ts";
import type { ActionPolicy } from "../../gate/ports/out/action.policy.ts";
import type {
  Message,
  NewMessage,
} from "../../message/domain/model/message.ts";
import type { NewQuestion } from "../../question/domain/model/question.ts";
import type { Clock } from "../../shared/clock.ts";
import type { EventPublisher } from "../../shared/event.publisher.ts";
import type { IdGenerator } from "../../shared/id.generator.ts";
import type { TaskChange } from "../../task/domain/model/task-change.ts";
import type { ToolOfferReader } from "../../turn/ports/out/tool-offer.reader.ts";
import type {
  ApprovalUseCases,
  EntityDeps,
  TaskReads,
  TurnAgentQueries,
} from "../entity-use-cases.ts";
import type { EffectSink, ToolPath } from "./interceptor.ts";

/** The task of the trigger's thread, read from the store (ADR 0160). */
export type TaskContext = { id: string; workspace?: string };

export type ToolCallContext = {
  trigger: Message;
  spec: AgentSpec;
  agent: AgentFolderReader;
  gate: ActionPolicy;
  /** Fresh ids for what the call creates, such as a task (ADR 0142). */
  ids: IdGenerator;
  /** The time, for what the call records (ADR 0142). */
  clock: Clock;
  /** The trigger's thread, for the limit rules (ADR 0035). */
  thread: ThreadContext;
  /** Where an `ask` is recorded and a grant used (ADR 0037). */
  approvals: ApprovalUseCases;
  /** The use cases of the features, for their tools. */
  features: FeatureUseCases;
  events?: EventPublisher;
  /** The task reads the task and feedback tools use. */
  tasks: TaskReads;
  /** Native turns buffer audit rows for the commit; agentbus writes them at once. */
  audit: (entry: AuditEntry) => void;
  outgoing: NewMessage[];
  /** Questions to the human, held like `outgoing` until the turn commits (ADR 0055). */
  questions: NewQuestion[];
  /** Task changes, held like `outgoing` until the turn commits (ADR 0065). */
  taskOps: TaskChange[];
  /** The newest item each kind of read gave in this turn, by the read's key. */
  givenReads: Map<string, number>;
  /** Whether this turn is offered a tool it names. */
  toolOffers: ToolOfferReader;
  /** Tools from the agent's `agent.ts` (ADR 0082). */
  tools?: Map<string, AgentTool>;
  /** The native turn's capability servers (ADR 0100). */
  capabilities?: CapabilitySession;
  /** Where the call came in; `native` when unset (ADR 0128). */
  path?: ToolPath;
  /** Records the effects the chain's execute stage performed (ADR 0128). */
  effects?: EffectSink;
  /** The task this turn works on, for the plugin tools (ADR 0160). */
  task?: TaskContext;
} & Omit<EntityDeps, "agents"> & { agents: TurnAgentQueries };
