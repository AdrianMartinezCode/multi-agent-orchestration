import type {
  BaseContext,
  ChainContext,
  ChainState,
  Interceptor,
} from "../core/app/chain/types.ts";
import type { TaskServiceDeps } from "../core/app/task-service.ts";
import type { KindRuntime } from "../core/app/workflows/kind-runtime.ts";
import type { Agent } from "../core/domain/agent.ts";
import type { FieldSpec } from "../core/domain/agent-config/field-spec.ts";
import type { PlValue, Fact as PrologFact } from "../core/domain/gate.ts";
import type {
  AgentSpec,
  FeatureAction,
  GateResult,
  TeamId,
  ToolCall,
} from "../core/domain/types.ts";
import type { GateInput } from "../ports/gate.ts";
import type { Repositories, Store } from "../ports/store/store.ts";
import type { Caller, Task } from "../ports/store/task.ts";

export type { FieldSpec };

/** One Prolog fact, `{ name, args }`, as the gate asserts it. */
export type Fact = PrologFact;

/** Defined in `core/domain/action.ts`, so the gate's input type needs no feature file. */
export type { FeatureAction };

/** A tool a feature offers agents; `execute` runs only after the chain allows it. */
export type FeatureTool = {
  /** The call name the model uses. */
  name: string;
  /** The action kind `toAction` makes; unique across features. */
  kind: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Whether this agent sees the tool; all agents when unset. */
  offered?: (spec: AgentSpec) => boolean;
  /** Reads or writes memory notes: never offered to a memoryless agent. */
  memory?: true;
  toAction: (call: ToolCall) => { action: FeatureAction } | { error: string };
  /** The action as the Prolog list `actionTerm` gives the rules. */
  term: (action: FeatureAction, input: GateInput) => PlValue[];
  /**
   * Checks before the gate; may rewrite the action. `team` is the team a
   * `team:<id>` target resolved from (ADR 0096): it reaches the gate and
   * `execute` through the chain state, not the action, so audit args stay as called.
   */
  prepare?: (
    action: FeatureAction,
    ctx: ChainContext,
  ) => { action: FeatureAction; team?: TeamId } | { error: string };
  facts?: (
    action: FeatureAction,
    ctx: ChainContext,
  ) => NonNullable<GateInput["task"]>;
  execute: (
    action: FeatureAction,
    ctx: ChainContext,
    decision: GateResult,
    /** The resolved team and the gate's task facts. */
    state: Readonly<Pick<ChainState, "team" | "facts">>,
  ) => string;
};

/** A tool on `/mcp/external`; it runs outside the chain and returns an object. */
export type ExternalTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /**
   * Whether `caller` sees the tool, read on each list (ADR 0134). Such tools
   * follow the notice tools; all callers see the tool when unset.
   */
  offered?: (deps: TaskServiceDeps, caller: Caller) => boolean;
  call: (
    deps: TaskServiceDeps,
    caller: Caller,
    args: Record<string, unknown>,
    /** The calling session ("" without one), for subscriptions (ADR 0118). */
    session: string,
    /** The MCP request's abort signal, for a call that waits (ADR 0138). */
    signal?: AbortSignal,
  ) => Promise<unknown>;
};

/** What a feature adds to the external MCP server (ADR 0066). */
export type ExternalPart = {
  tools: ExternalTool[];
  /** Appended to the server's instructions. */
  instructions?: string;
  /** Extra keys `get_task` shows for a task. */
  taskView?: (
    deps: TaskServiceDeps,
    caller: Caller,
    taskId: string,
  ) => Record<string, unknown>;
  /** A line added to a notice about a finished task. */
  noticeHint?: string;
};

/**
 * What an agent's context is built for: a turn (its store and thread), or the
 * load with no turn yet (`store` and `thread` null).
 */
export type TurnContext = {
  memoryRoot: string;
  store: Pick<Repositories, "tasks"> | null;
  thread: string | null;
  /**
   * The agents of the plugins whose repo holds `workspace` (ADR 0164), or null
   * when none does or the agent has no plugin registry to ask.
   */
  pluginAgentsOf: (workspace: string) => PluginAgentInfo[] | null;
};

/** A plugin agent as another agent's context lists it. */
export type PluginAgentInfo = { id: string; description: string };

/**
 * One feature module's core slots: what core reads, through `registry.ts` (ADR
 * 0128). The adapter slots (routes, migrations, cli, stores) are in
 * `adapter-types.ts`, which core never imports (ADR 0142).
 */
export type Feature = {
  id: string;
  /** A whole section of the agent's context, heading included, or "" (ADR 0132). */
  context?: (spec: AgentSpec, turn: TurnContext) => string;
  /** Keys `GET /api/agents/:id` shows for an agent, like `ExternalPart.taskView`. */
  agentView?: (agent: Agent) => Record<string, unknown>;
  tools?: FeatureTool[];
  /**
   * Agents this feature says get no tools and no feature context at all: a
   * native turn offers the model nothing, so it can only answer in text.
   */
  toolless?: (spec: AgentSpec) => boolean;
  /**
   * Agents this feature says keep no memory: they get no `memory` tool and no
   * memory section, and keep their other tools and context.
   */
  memoryless?: (spec: AgentSpec) => boolean;
  /** Its `context` is the memory section, which a memoryless agent does not get. */
  memorySection?: true;
  interceptors?: Interceptor<BaseContext>[];
  frontmatter?: FieldSpec[];
  /** Keys `team.md` accepts besides the core ones; values go in `Team.fields` by `specKey`. */
  teamFrontmatter?: FieldSpec[];
  /** Agent facts for one spec. */
  facts?: (spec: AgentSpec) => Fact[];
  /** The predicate names `facts` may assert; unique across features. */
  factNames?: string[];
  external?: ExternalPart;
  /**
   * Whether the task still waits on something of this feature's, read when its
   * thread goes quiet (ADR 0198). While true the task stays `working`, so the
   * feature must send a message into the task's thread when the wait ends, also
   * after a restart: nothing else moves the task on.
   */
  holdsTask?: (store: Store, task: Task) => boolean;
  /** What a workflow kind reads from the store, by kind name (ADR 0122). */
  workflowKinds?: Record<string, KindRuntime>;
  dependsOn?: string[];
};
