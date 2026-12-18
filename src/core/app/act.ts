import { registry } from "../../features/registry.ts";
import type { CapabilitySession } from "../../ports/capabilities.ts";
import type { Clock } from "../../ports/clock.ts";
import type { Definitions } from "../../ports/definitions.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { Gate, ThreadContext } from "../../ports/gate.ts";
import type { Ids } from "../../ports/ids.ts";
import type { AuditEntry } from "../../ports/store/audit.ts";
import type { NewQuestion } from "../../ports/store/question.ts";
import type { FeatureRepositories } from "../../ports/store/store.ts";
import type { Workspace } from "../../ports/workspace.ts";
import type { Agent } from "../domain/agent.ts";
import type { AgentTool } from "../domain/agent-code.ts";
import type {
  AgentSpec,
  Envelope,
  GateResult,
  ToolCall,
} from "../domain/types.ts";
import type { ApprovalPorts, SettleDeps } from "./approvals.ts";
import type { CancelRegistry } from "./cancel.ts";
import { CORE_STEPS } from "./chain/core-steps.ts";
import { newEffectSink, runChain } from "./chain/run.ts";
import type { ChainState, EffectSink, ToolPath } from "./chain/types.ts";
import type { TaskOp, TaskOpsStore } from "./tasks.ts";

/**
 * What a tool call reaches through its context: approvals, the task
 * operations, and the repositories features own.
 */
export type ActStore = ApprovalPorts & TaskOpsStore & FeatureRepositories;

/** A message a turn wants to send; enqueued only when the turn commits. */
export type Outgoing = Omit<Envelope, "id" | "createdAt">;

/**
 * What the plugin tools of an agent with `manages_plugins` need to reach the
 * registry: the inputs of `pluginsDeps` (ADR 0160). Unset on a server with no
 * registry file.
 */
export type PluginsEnv = {
  file: string;
  serverRoot: string;
  store: TaskOpsStore;
  clock: Clock;
  events?: EventPublisher;
  cancels?: CancelRegistry;
};

/** The task of the trigger's thread, read from the store (ADR 0160). */
export type TaskContext = { id: string; workspace?: string };

export type ActContext = {
  trigger: Envelope;
  spec: AgentSpec;
  agent: Agent;
  gate: Gate;
  /** Normalises the folder a `create_task` names (ADR 0073). */
  workspace: Workspace;
  /** Teams, for `team:<id>` addresses (ADR 0096); agents and workflows for the feature tools. */
  definitions: Definitions;
  /** Fresh ids for what the call creates, such as a task (ADR 0142). */
  ids: Ids;
  /** The time, for what the call records (ADR 0142). */
  clock: Clock;
  /** The trigger's thread, for the limit rules (ADR 0035). */
  thread: ThreadContext;
  /** Where an `ask` is recorded and a grant used (ADR 0037). */
  approvals: SettleDeps & { store: ActStore };
  /** Native turns buffer audit rows for the commit; agentbus writes them at once. */
  audit: (entry: AuditEntry) => void;
  outgoing: Outgoing[];
  /** Questions to the human, held like `outgoing` until the turn commits (ADR 0055). */
  questions: NewQuestion[];
  /** Task changes, held like `outgoing` until the turn commits (ADR 0065). */
  taskOps: TaskOp[];
  /** Tools from the agent's `agent.ts` (ADR 0082). */
  tools?: Map<string, AgentTool>;
  /** The native turn's capability servers (ADR 0100). */
  capabilities?: CapabilitySession;
  /** Where the call came in; `native` when unset (ADR 0128). */
  path?: ToolPath;
  /** Records the effects the chain's execute stage performed (ADR 0128). */
  effects?: EffectSink;
  /** The plugin registry's inputs, for the plugin tools (ADR 0160). */
  plugins?: PluginsEnv;
  /** The task this turn works on, for the plugin tools (ADR 0160). */
  task?: TaskContext;
};

export type ToolOutcome = { content: string; decision?: GateResult };

/**
 * Checks one tool call (a bus tool such as `send_message` or the task tools, a
 * feature's tool, or one of the agent's code tools) with the
 * gate and applies it if allowed. Shared by native turns and the agentbus MCP
 * endpoint, so both kinds of agent get the same checks, texts and guarantees.
 * Every kind, capability tools too, runs on the interceptor chain (ADR 0128).
 */
export async function runTool(
  call: ToolCall,
  ctx: ActContext,
): Promise<ToolOutcome> {
  const state: ChainState = {
    call,
    ctx: {
      ...ctx,
      path: ctx.path ?? "native",
      effects: ctx.effects ?? newEffectSink(),
      agentId: ctx.spec.id,
      messageId: ctx.trigger.id,
    },
  };
  await runChain([...CORE_STEPS, ...registry.interceptors], state);
  return state.outcome ?? { content: `error: unknown tool '${call.name}'` };
}
