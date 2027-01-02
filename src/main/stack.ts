// The server and the dispatcher with both runners, built and started by the
// parts beside this file.
//
// The order in which the server starts its parts:
//  1. `stack-core.ts`: feature wiring, the event bus, the first use cases, the
//     entities and plugin roots, the port, the recording of tool calls, the turn
//     registries, the token, the event sources, and the dismissal of stale waits.
//  2. `stack-services.ts`: the models, the Prolog engine, and the use cases the
//     later parts share, the feature ones included.
//  3. `stack-http.ts`: the app, the watch of the plugin registry, and the server
//     listening.
//  4. `stack-dispatcher.ts`: the runners and the dispatcher.
//  5. `stack-background.ts`: each feature's start, the watchdog, the worktree
//     sweep (only with `sweep` given) and the schedules, which fire only when
//     `fireSchedules` is called.
//
// The order in which `close` stops them: the watchdog, the plugin registry
// watch, the sweep (aborted), the server; then it waits for the sweep to end.

import type { AntigravitySettings } from "../adapters/out/antigravity/antigravity.runner.ts";
import type { ClaudeCliSettings } from "../adapters/out/claude/claude-cli.runner.ts";
import type { QueryFn } from "../adapters/out/claude/claude-sdk.runner.ts";
import type { Gh } from "../adapters/out/git/sweep-exec.ts";
import type { CatalogModelGatewayFactory } from "../adapters/out/models/catalog-model-gateway.factory.ts";
import type { DispatcherProcess } from "../core/engine/dispatcher.process.ts";
import type { ModelGatewayFactory } from "../core/model/ports/out/model-gateway.factory.ts";
import type { PluginRoot } from "../core/plugin/domain/model/plugin-root.ts";
import type { Clock } from "../core/shared/clock.ts";
import type { IdGenerator } from "../core/shared/id.generator.ts";
import type { TurnOutcome } from "../core/turn/domain/model/turn.ts";
import type { NoteReviewerGateway } from "../features/feedback/ports/out/note-reviewer.gateway.ts";
import type { ReactionReaderGateway } from "../features/feedback/ports/out/reaction-reader.gateway.ts";
import type { Repositories } from "./repositories.ts";
import { startBackground } from "./stack-background.ts";
import { stackCore } from "./stack-core.ts";
import { stackDispatcher } from "./stack-dispatcher.ts";
import { startHttp } from "./stack-http.ts";
import { stackServices } from "./stack-services.ts";

export type StackOptions = {
  store: Repositories;
  agentsDir: string;
  /** Plugin roots loaded besides core (ADR 0154); the registry fills it later, tests pass it now. */
  pluginRoots?: readonly PluginRoot[];
  /**
   * The plugin registry file `GET /api/plugins` lists and the server watches
   * for `plugins_changed` (ADR 0154). None, as in the sandbox scripts: no plugins.
   */
  pluginsFile?: string;
  /**
   * What reads reactions and reviews proposed notes with the `claude` command
   * (ADR 0172, 0184). None, as in tests and the sandbox scripts: nothing is
   * read and every note goes to the human.
   */
  reactionReader?: ReactionReaderGateway;
  noteReviewer?: NoteReviewerGateway;
  /** Prolog rules; defaults to `rules/` next to the agents folder. */
  rulesDir?: string;
  /** Outside event sources; defaults to `config/events.json` next to the agents folder. */
  eventsConfig?: string;
  /** Where webhook secrets are read from; defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Problems worth a line on stderr (bad source entries); defaults to stderr. */
  warn?: (line: string) => void;
  /** 0 lets the OS pick a free port. */
  port: number;
  /** The page and the API need no token from local requests (ADR 0083). */
  noAuth?: boolean;
  onTurn?: (outcome: TurnOutcome) => void;
  /** Model lookup for native agents; defaults to the catalog. */
  models?: ModelGatewayFactory;
  /** Models, chains and routers (ADR 0062); defaults to `modelsConfig` unless `models` is given. */
  catalog?: CatalogModelGatewayFactory;
  /** Defaults to `config/models.json`. */
  modelsConfig?: string;
  /** Overrides for the Claude Code runner (tests pass a fake `bin` and `env`). */
  claude?: Partial<
    Pick<ClaudeCliSettings, "bin" | "env" | "timeoutMs" | "worktreesDir">
  >;
  /** Overrides for the Antigravity runner; a test must pass a fake `bin`. */
  antigravity?: Partial<
    Pick<AntigravitySettings, "bin" | "env" | "home" | "timeoutMs">
  >;
  /** The Agent SDK's query(); tests pass a fake (ADR 0068). */
  query?: QueryFn;
  /** Minutes without progress before a task stalls; 0 turns the watchdog off (ADR 0117). */
  stallMinutes?: number;
  /** Above this a workflow run needs an approval (`--run-approval-usd`). */
  runApprovalLimitUsd?: number;
  /** Narrows who is offered the `workflow` tool: ids, `*` for all (unset), `[]` for nobody. */
  workflowTool?: readonly string[];
  /** Who is offered the `channel` tool: ids or `*` for all; nobody when unset. */
  channelTool?: readonly string[];
  /** Turns the dispatcher runs at once; the watchdog waits while all are busy. */
  parallel?: number;
  /** Where agents' notes live; defaults to `data/memory` under the process root (ADR 0125). */
  memoryDir?: string;
  /**
   * Given: the worktree and branch sweep runs at start and hourly, with its
   * report in `dataDir`. None: nothing is ever swept.
   */
  sweep?: { dataDir: string; gh?: Gh };
  /** Time and timers for the engine; defaults to the system clock. */
  clock?: Clock;
  /** Ids and tokens for the engine; defaults to the system ones. */
  ids?: IdGenerator;
};

export type Stack = {
  dispatcher: DispatcherProcess;
  /** Fires due schedules (ADR 0038); the poll loop calls it each tick. */
  fireSchedules: (now?: Date) => number;
  port: number;
  token: string;
  close: () => Promise<void>;
};

/**
 * The server and the dispatcher with both runners, sharing one event bus and
 * one turn registry: Claude Code turns call this server's `/gate` and `/mcp`.
 * Worktrees go in `data/worktrees` next to the agents folder. One Prolog
 * engine decides for every caller: native turns, `/gate` and agentbus.
 */
export async function startStack(opts: StackOptions): Promise<Stack> {
  const core = await stackCore(opts);
  const services = await stackServices(core, opts);
  const { server, stopPluginsWatch } = await startHttp(core, services, opts);
  const dispatcher = stackDispatcher(core, services, opts);
  const { fireSchedules, stopWatchdog, stopSweeps, stopFeatures } =
    startBackground(core, services, dispatcher, opts);
  return {
    dispatcher,
    fireSchedules,
    port: core.port,
    token: core.token,
    close: async () => {
      stopWatchdog();
      stopPluginsWatch();
      // Aborted at once; awaited last, so nothing is removed once closed.
      const swept = stopSweeps();
      // The caller closes the database after this resolves.
      const stopped = stopFeatures();
      await server.close();
      await swept;
      await stopped;
    },
  };
}
