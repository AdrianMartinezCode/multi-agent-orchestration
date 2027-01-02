import type { AgentFolder } from "../core/agent/domain/model/agent-folder.ts";
import type { TeamId } from "../core/agent/domain/model/agent-id.ts";
import type { AgentSpec } from "../core/agent/domain/model/agent-spec.ts";
import type { FieldSpec } from "../core/agent/domain/model/field-spec.ts";
import type {
  BaseContext,
  ChainContext,
  ChainState,
  Interceptor,
} from "../core/engine/tool-call/interceptor.ts";
import type { FeatureAction } from "../core/gate/domain/model/action.ts";
import type {
  PlValue,
  Fact as PrologFact,
} from "../core/gate/domain/model/fact.ts";
import type { GateInput } from "../core/gate/domain/model/gate-input.ts";
import type { GateResult } from "../core/gate/domain/model/gate-result.ts";
import type { Caller } from "../core/shared/caller.ts";
import type { Task } from "../core/task/domain/model/task.ts";
import type { TaskRepository } from "../core/task/ports/out/task.repository.ts";
import type { ToolCall } from "../core/turn/domain/model/tool-call.ts";
import type { FeatureDeps } from "./feature-deps.ts";

/**
 * The repositories features own (ADR 0142). Core names none of them: each
 * feature adds its own in its `ports/` folder by declaration merging, and
 * builds it through the `stores` slot of its registry entry. Code that needs
 * one takes the feature's own type (`FeedbackRepos`).
 */
// biome-ignore lint/suspicious/noEmptyInterface: open for features to merge into
export interface FeatureRepositories {}

export type { FieldSpec };

/**
 * The use cases of each feature, by its id. A feature adds its own by
 * declaration merging; `main` builds them (`featureUseCases`).
 */
// biome-ignore lint/suspicious/noEmptyInterface: open for features to merge into
export interface FeatureUseCases {}

/** One Prolog fact, `{ name, args }`, as the gate asserts it. */
export type Fact = PrologFact;

/** Defined in `core/gate/domain/model/action.ts`, so the gate's input type needs no feature file. */
export type { FeatureAction };

/**
 * A tool whose `prepare` and `execute` may take time: what a feature declares
 * and the registry holds. The chain awaits a promise either of them returns.
 */
export type AnyFeatureTool = FeatureTool<
  string | Promise<string>,
  Prepared | Promise<Prepared>
>;

/**
 * A tool a feature offers agents; `execute` runs only after the chain allows it.
 * Without type arguments it answers at once, so a caller reads a string.
 */
export type FeatureTool<
  Answer extends string | Promise<string> = string,
  Checked extends Prepared | Promise<Prepared> = Prepared,
> = {
  /** The call name the model uses. */
  name: string;
  /** The action kind `toAction` makes; unique across features. */
  kind: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Whether this agent sees the tool; all agents when unset. */
  offered?: (spec: AgentSpec) => boolean;
  /**
   * Whether this turn sees the tool, read when its tools are listed and again
   * when one is called; every turn when unset. A tool it keeps out of a turn
   * is unknown there. It narrows `offered`, it never widens it.
   */
  offeredIn?: (
    repositories: FeatureRepositories,
    turn: { agent: string; thread: string },
    /** The features' use cases, where what is stored does not answer it. */
    useCases: Partial<FeatureUseCases>,
  ) => boolean;
  /**
   * Offered only to agents that a server option lets have it; a server without
   * the option keeps it out of every turn. It narrows `offered`.
   */
  optIn?: true;
  /** What an approval and the audit show of the action, in place of its fields. */
  label?: (action: FeatureAction) => Record<string, unknown> | undefined;
  /** What only the approval adds to the label: long texts the audit does not keep. */
  whole?: (action: FeatureAction) => Record<string, unknown> | undefined;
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
  prepare?: (action: FeatureAction, ctx: ChainContext) => Checked;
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
  ) => Answer;
};

/** What `prepare` answers: the action the gate sees, or why there is none. */
export type Prepared =
  | { action: FeatureAction; team?: TeamId }
  | { error: string };

/** A tool on `/mcp/external`; it runs outside the chain and returns an object. */
export type ExternalTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /**
   * Whether `caller` sees the tool, read on each list (ADR 0134). Such tools
   * follow the notice tools; all callers see the tool when unset.
   */
  offered?: (deps: FeatureDeps, caller: Caller) => boolean;
  call: (
    deps: FeatureDeps,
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
    deps: FeatureDeps,
    caller: Caller,
    taskId: string,
  ) => Record<string, unknown>;
  /** A line added to a notice about a finished task. */
  noticeHint?: string;
};

/**
 * What an agent's context is built for: a turn (the tasks' reads and its
 * thread), or the load with no turn yet (`tasks` and `thread` null).
 */
export type TurnContext = {
  memoryRoot: string;
  tasks: Pick<TaskRepository, "ofThread"> | null;
  thread: string | null;
  /**
   * The agents of the plugins whose repo holds `workspace` (ADR 0164), or null
   * when none does or the agent has no plugin registry to ask.
   */
  pluginAgentsOf: (workspace: string) => PluginAgentInfo[] | null;
};

/**
 * What a turn's prompt takes from stored state: `standing` goes with the
 * features' context, and `now`, which changes, with the turn's own context, so
 * that the prompt cache holds.
 */
export type TurnBlocks = (turn: {
  spec: AgentSpec;
  thread: string;
  memoryRoot: string;
}) => { standing: string; now: string };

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
  agentView?: (agent: AgentFolder) => Record<string, unknown>;
  tools?: AnyFeatureTool[];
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
   * Why the task still waits on something of this feature's, or undefined, read
   * when its thread goes quiet (ADR 0198). While held the task stays `working`
   * and its agent cannot complete it; the words are the answer it gets. The
   * feature must send a message into the task's thread when the wait ends, also
   * after a restart: nothing else moves the task on.
   */
  holdsTask?: (
    repositories: FeatureRepositories,
    task: Task,
  ) => string | undefined;
  dependsOn?: string[];
};
