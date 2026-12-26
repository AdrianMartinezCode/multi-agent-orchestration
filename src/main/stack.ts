import { join } from "node:path";
import {
  AntigravityRunner,
  type AntigravityRunnerDeps,
} from "../adapters/antigravity/runner.ts";
import { capabilityHost } from "../adapters/capabilities/session.ts";
import { defaultWorktreesDir } from "../adapters/claude/instances.ts";
import {
  ClaudeCodeRunner,
  type ClaudeRunnerDeps,
} from "../adapters/claude/runner.ts";
import {
  ClaudeSdkRunner,
  type QueryFn,
} from "../adapters/claude/sdk-runner.ts";
import { loadAllAgents, loadAllSpecs } from "../adapters/definitions/agents.ts";
import { fsDefinitions } from "../adapters/definitions/definitions.ts";
import { loadModelsConfig } from "../adapters/definitions/models.ts";
import {
  addAgentSources,
  addPluginSources,
  loadSources,
} from "../adapters/definitions/sources.ts";
import { gitWorkspace } from "../adapters/git/workspace.ts";
import { createApp } from "../adapters/http/app.ts";
import { freePort, listenLocal } from "../adapters/http/start.ts";
import { EventBus } from "../adapters/memory/event-bus.ts";
import { openaiModelFactory } from "../adapters/openai/factory.ts";
import { PrologEngine } from "../adapters/swipl/engine.ts";
import { systemClock } from "../adapters/system/clock.ts";
import { systemIds } from "../adapters/system/ids.ts";
import { CancelRegistry } from "../core/app/cancel.ts";
import { dismissStale } from "../core/app/dismiss.ts";
import { Dispatcher } from "../core/app/dispatcher.ts";
import { NativeRunner } from "../core/app/loop.ts";
import { ModelCatalog } from "../core/app/models/catalog.ts";
import { CodeRunner } from "../core/app/runners/code.ts";
import { fireDueSchedules } from "../core/app/schedules.ts";
import { recordTaskToolCalls } from "../core/app/tasks.ts";
import { TurnRegistry } from "../core/app/turns.ts";
import { STALL_MINUTES_DEFAULT, startWatchdog } from "../core/app/watchdog.ts";
import { modeFor } from "../core/domain/gate-traces.ts";
import {
  corePluginRoot,
  type PluginRoot,
  type PluginRoots,
} from "../core/domain/plugin-root.ts";
import type { RunnerName } from "../core/domain/types.ts";
import { adapterRegistry } from "../features/adapter-registry.ts";
import { watchRegistryFile } from "../features/plugins/adapters/watch.ts";
import { pluginsDeps } from "../features/plugins/adapters/wiring.ts";
import { loadableRoots } from "../features/plugins/app/roots.ts";
import type { Clock } from "../ports/clock.ts";
import type { Ids } from "../ports/ids.ts";
import type { ModelAdapter } from "../ports/model.ts";
import type { AgentRunner, TurnOutcome } from "../ports/runner.ts";
import type { Store } from "../ports/store/store.ts";
import { prologDeps } from "./deps.ts";
import { wireFeatures } from "./features.ts";

export type StackOptions = {
  store: Store;
  agentsDir: string;
  /** Plugin roots loaded besides core (ADR 0154); the registry fills it later, tests pass it now. */
  pluginRoots?: readonly PluginRoot[];
  /**
   * The plugin registry file `GET /api/plugins` lists and the server watches
   * for `plugins_changed` (ADR 0154). None, as in the sandbox scripts: no plugins.
   */
  pluginsFile?: string;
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
  models?: (alias: string) => ModelAdapter;
  /** Models, chains and routers (ADR 0062); defaults to `modelsConfig` unless `models` is given. */
  catalog?: ModelCatalog;
  /** Defaults to `config/models.json`. */
  modelsConfig?: string;
  /** Overrides for the Claude Code runner (tests pass a fake `bin` and `env`). */
  claude?: Partial<
    Pick<ClaudeRunnerDeps, "bin" | "env" | "timeoutMs" | "worktreesDir">
  >;
  /** Overrides for the Antigravity runner; a test must pass a fake `bin`. */
  antigravity?: Partial<
    Pick<AntigravityRunnerDeps, "bin" | "env" | "home" | "timeoutMs">
  >;
  /** The Agent SDK's query(); tests pass a fake (ADR 0068). */
  query?: QueryFn;
  /** Minutes without progress before a task stalls; 0 turns the watchdog off (ADR 0117). */
  stallMinutes?: number;
  /** Turns the dispatcher runs at once; the watchdog waits while all are busy. */
  parallel?: number;
  /** Where agents' notes live; defaults to `data/memory` under the process root (ADR 0125). */
  memoryDir?: string;
  /** Time and timers for the engine; defaults to the system clock. */
  clock?: Clock;
  /** Ids and tokens for the engine; defaults to the system ones. */
  ids?: Ids;
};

export type Stack = {
  dispatcher: Dispatcher;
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
  const { store, agentsDir } = opts;
  wireFeatures();
  const clock = opts.clock ?? systemClock;
  const ids = opts.ids ?? systemIds;
  const warn =
    opts.warn ?? ((line: string) => process.stderr.write(`${line}\n`));
  // The given roots, then the registry's loadable ones with their trusted hash;
  // read on every load, so add, remove, enable and trust apply without a restart.
  const pluginRoots = registryRoots({
    fixed: opts.pluginRoots ?? [],
    file: opts.pluginsFile,
    serverRoot: corePluginRoot(agentsDir).serverRoot,
    store,
    clock,
    warn,
  });
  const definitions = fsDefinitions(agentsDir, pluginRoots);
  const workspace = gitWorkspace;
  const capabilities = capabilityHost();
  const port = opts.port === 0 ? await freePort() : opts.port;
  const events = new EventBus();
  recordTaskToolCalls(store, events);
  const turns = new TurnRegistry(ids);
  const cancels = new CancelRegistry(clock);
  cancels.follow(events);
  const token = ids.token();
  const { serverRoot } = definitions.root;
  // config/events.json, then each agent's own events.json (ADR 0085), then
  // those of the plugins whose code is trusted and current (ADR 0154).
  const sources = addPluginSources(
    addAgentSources(
      loadSources(
        opts.eventsConfig ?? join(serverRoot, "config", "events.json"),
        opts.env,
      ),
      agentsDir,
      opts.env,
    ),
    pluginRoots,
    opts.env,
  );
  for (const error of sources.errors) warn(error);
  // What ended tasks left waiting for the human, once per start (ADR 0093).
  const stale = dismissStale(store);
  if (stale.approvals.length + stale.questions.length > 0) {
    warn(
      `dismissed ${stale.approvals.length} stale approval(s), ${stale.questions.length} question(s)`,
    );
  }
  const catalog =
    opts.catalog ??
    (opts.models
      ? undefined
      : new ModelCatalog(
          loadModelsConfig(opts.modelsConfig),
          clock,
          opts.env ?? process.env,
          openaiModelFactory,
        ));
  const rulesDir = opts.rulesDir ?? join(serverRoot, "rules");
  const { gate, actionKey, reaches, handsTasks, explainer } = prologDeps({
    engine: await PrologEngine.start(),
    rulesDir,
    agentsDir,
    plugins: pluginRoots,
    granted: (agent, key) => store.approvals.grantFor(agent, key) !== null,
    // Read on each decision, so a changed setting applies to the next one (ADR 0153).
    traceMode: (agent) => modeFor(store.traceSettings.get(), agent),
  });
  const worktreesDir =
    opts.claude?.worktreesDir ?? defaultWorktreesDir(agentsDir);
  const app = createApp({
    store,
    agentsDir,
    worktreesDir,
    token,
    port,
    ...(opts.noAuth && { noAuth: true }),
    events,
    turns,
    cancels,
    clock,
    ids,
    workspace,
    definitions,
    gate,
    actionKey,
    reaches,
    handsTasks,
    explainer,
    rulesDir,
    webhooks: sources.webhooks,
    ...(catalog && { models: catalog }),
    ...(opts.memoryDir !== undefined && { memoryRoot: opts.memoryDir }),
    ...(opts.pluginsFile !== undefined && { pluginsFile: opts.pluginsFile }),
  });
  // The CLI writes the registry from another process: poll its mtime (ADR 0154).
  const stopPluginsWatch = opts.pluginsFile
    ? watchRegistryFile(opts.pluginsFile, events, clock)
    : () => {};
  const server = await listenLocal(app, port);

  const native = new NativeRunner({
    store,
    gate,
    actionKey,
    workspace,
    definitions,
    ids,
    capabilities,
    // Adapters are built on first use and reused, so chains share health.
    models: opts.models ?? ((name) => (catalog as ModelCatalog).get(name)),
    clock,
    events,
    cancels,
    ...(opts.pluginsFile !== undefined && { pluginsFile: opts.pluginsFile }),
  });
  const claudeDeps = {
    store,
    turns,
    port,
    events,
    ...opts.claude,
    worktreesDir,
  };
  // One runner per runner kind (ADR 0081).
  const runners: Record<RunnerName, AgentRunner> = {
    native,
    "claude-cli": new ClaudeCodeRunner(claudeDeps),
    "antigravity-cli": new AntigravityRunner({
      store,
      turns,
      port,
      events,
      ...opts.antigravity,
      worktreesDir,
    }),
    code: new CodeRunner({
      store,
      gate,
      actionKey,
      ids,
      clock,
      workspace,
      definitions,
      events,
      cancels,
      ...(opts.pluginsFile !== undefined && { pluginsFile: opts.pluginsFile }),
    }),
    "claude-sdk": new ClaudeSdkRunner({
      ...claudeDeps,
      gate,
      actionKey,
      ...(opts.query && { query: opts.query }),
    }),
  };
  const dispatcher = new Dispatcher({
    store,
    agents: (id) =>
      loadAllAgents(agentsDir, pluginRoots, opts.memoryDir).find(
        (a) => a.id === id,
      ),
    instantiated: () =>
      instantiatedAgents(agentsDir, pluginRoots, opts.memoryDir),
    taskLimits: () =>
      Object.fromEntries(
        loadAllSpecs(agentsDir, pluginRoots, opts.memoryDir).flatMap((s) =>
          s.maxConcurrentTasks ? [[s.id, s.maxConcurrentTasks]] : [],
        ),
      ),
    runners,
    gate,
    clock,
    events,
    cancels,
    ...(opts.onTurn && { onTurn: opts.onTurn }),
  });
  // What each feature does once at start, such as marking dead eval runs (E3).
  for (const { run } of adapterRegistry.starts) {
    run({
      store,
      gate,
      definitions,
      workspace,
      clock,
      ids,
      events,
      cancels,
      worktreesDir,
      ...(opts.parallel !== undefined && { parallel: opts.parallel }),
    });
  }
  // Tasks whose work stopped moving are resumed once or failed (ADR 0117).
  const stopWatchdog = startWatchdog({
    store,
    cancels,
    clock,
    events,
    stallMs: (opts.stallMinutes ?? STALL_MINUTES_DEFAULT) * 60_000,
    parallel: opts.parallel ?? Number.POSITIVE_INFINITY,
    holding: () => dispatcher.holding,
  });
  return {
    dispatcher,
    fireSchedules: (now) =>
      fireDueSchedules(
        { store, definitions, events, warn, clock, ids },
        sources.schedules,
        now,
      ),
    port,
    token,
    close: () => {
      stopWatchdog();
      stopPluginsWatch();
      return server.close();
    },
  };
}

/**
 * The plugin roots the stack loads: `fixed`, then the registry's enabled,
 * unbroken plugins (E2). An unreadable registry file loads none of them and is
 * reported once per message, so one bad file does not stop core.
 */
function registryRoots(opts: {
  fixed: readonly PluginRoot[];
  file: string | undefined;
  serverRoot: string;
  store: Store;
  clock: Clock;
  warn: (line: string) => void;
}): () => readonly PluginRoot[] {
  const { fixed, file } = opts;
  if (file === undefined) return () => fixed;
  const deps = pluginsDeps({
    file,
    serverRoot: opts.serverRoot,
    store: opts.store,
    clock: opts.clock,
  });
  let reported = "";
  return () => {
    try {
      return [...fixed, ...loadableRoots(deps)];
    } catch (err) {
      const message = (err as Error).message;
      if (message !== reported) opts.warn(message);
      reported = message;
      return fixed;
    }
  };
}

/** Agents whose `agent.md` says `kind: instantiated`; a broken one counts as static. */
function instantiatedAgents(
  agentsDir: string,
  pluginRoots: PluginRoots,
  memoryRoot?: string,
): string[] {
  return loadAllAgents(agentsDir, pluginRoots, memoryRoot).flatMap((a) => {
    try {
      return a.load().kind === "instantiated" ? [a.id] : [];
    } catch {
      return [];
    }
  });
}
