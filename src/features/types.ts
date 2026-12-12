import type Database from "better-sqlite3";
import type { Hono } from "hono";
import type { CommandContext } from "../adapters/cli/commands.ts";
import type { PlValue, Fact as PrologFact } from "../adapters/swipl/engine.ts";
import type {
  BaseContext,
  ChainContext,
  ChainState,
  Interceptor,
} from "../core/app/chain/types.ts";
import type { TaskServiceDeps } from "../core/app/task-service.ts";
import type { Agent } from "../core/domain/agent.ts";
import type {
  AgentSpec,
  FeatureAction,
  GateResult,
  TeamId,
  ToolCall,
} from "../core/domain/types.ts";
import type { GateInput } from "../ports/gate.ts";
import type {
  FeatureRepositories,
  Repositories,
} from "../ports/store/store.ts";
import type { Caller } from "../ports/store/task.ts";

/** A frontmatter key a feature adds to `agent.md`. */
export type FieldSpec = {
  key: string;
  type: "string" | "boolean" | "number" | "string[]";
  /** The `AgentSpec` key its value goes in; absent when false or unset. */
  specKey: string;
};

/** One Prolog fact, `{ name, args }`, as the gate asserts it. */
export type Fact = PrologFact;

/** A schema step with its global `user_version` number; runs after the core schema. */
export type Migration = {
  version: number;
  up: (db: Database.Database) => void;
};

/** A `pnpm cli` subcommand a feature adds. */
export type CliCommand = {
  name: string;
  /** Its line in the usage text. */
  usage: string;
  /** The exit code it returns, 0 when none (ADR 0136); a thrown error exits 1. */
  run: (
    ctx: CommandContext & {
      json: boolean;
      /** The parsed global options, such as `--memory` (ADR 0132). */
      flags: Readonly<Record<string, string | boolean | undefined>>;
      /** A line to stderr, as written: no `error: ` prefix. */
      err: (line: string) => void;
    },
    args: string[],
  ) => Promise<number | undefined> | Promise<void> | number | undefined | void;
};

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
};

/** One feature module: everything it adds, listed in `registry.ts` (ADR 0128). */
export type Feature = {
  id: string;
  /** A whole section of the agent's context, heading included, or "" (ADR 0132). */
  context?: (spec: AgentSpec, turn: TurnContext) => string;
  /** Keys `GET /api/agents/:id` shows for an agent, like `ExternalPart.taskView`. */
  agentView?: (agent: Agent) => Record<string, unknown>;
  tools?: FeatureTool[];
  interceptors?: Interceptor<BaseContext>[];
  frontmatter?: FieldSpec[];
  /** Agent facts for one spec. */
  facts?: (spec: AgentSpec) => Fact[];
  /** The predicate names `facts` may assert; unique across features. */
  factNames?: string[];
  migrations?: Migration[];
  /**
   * Builds the repositories the feature owns from the shared database (ADR
   * 0142). Read by the SQLite store only; core never calls it.
   */
  stores?: (db: Database.Database) => Partial<FeatureRepositories>;
  routes?: (app: Hono, deps: TaskServiceDeps) => void;
  cli?: CliCommand[];
  external?: ExternalPart;
  dependsOn?: string[];
};

export const defineFeature = (f: Feature): Feature => f;
