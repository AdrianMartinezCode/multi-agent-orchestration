import { dirname, join, resolve } from "node:path";
import { loadAgents } from "../agent.ts";
import { CancelRegistry } from "../cancel.ts";
import { defaultWorktreesDir } from "../claude/instances.ts";
import { ClaudeCodeRunner, type ClaudeRunnerDeps } from "../claude/runner.ts";
import { Dispatcher } from "../dispatcher.ts";
import { EventBus } from "../events.ts";
import { NativeRunner } from "../loop.ts";
import { createModel, loadModelsConfig, type ModelAdapter } from "../model.ts";
import { prologDeps } from "../prolog/deps.ts";
import { PrologEngine } from "../prolog/engine.ts";
import type { TurnOutcome } from "../runner.ts";
import { createApp } from "../server/app.ts";
import { freePort, listenLocal } from "../server/start.ts";
import { loadSources } from "../sources/config.ts";
import { fireDueSchedules } from "../sources/schedule.ts";
import type { Store } from "../store.ts";
import { newToken } from "../token.ts";
import { TurnRegistry } from "../turns.ts";

export type StackOptions = {
  store: Store;
  agentsDir: string;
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
  onTurn?: (outcome: TurnOutcome) => void;
  /** Model lookup for native agents; defaults to `config/models.json`. */
  models?: (alias: string) => ModelAdapter;
  /** Overrides for the Claude Code runner (tests pass a fake `bin` and `env`). */
  claude?: Partial<
    Pick<ClaudeRunnerDeps, "bin" | "env" | "timeoutMs" | "worktreesDir">
  >;
};

export type Stack = {
  dispatcher: Dispatcher;
  /** Fires due schedules (ADR 0038); the poll loop calls it each tick. */
  fireSchedules: (now?: Date) => number;
  port: number;
  token: string;
  close: () => Promise<void>;
};

/** Model adapters created on first use and reused. */
function lazyModels(): (alias: string) => ModelAdapter {
  const config = loadModelsConfig();
  const models = new Map<string, ModelAdapter>();
  return (alias) => {
    let model = models.get(alias);
    if (!model) {
      model = createModel(alias, config);
      models.set(alias, model);
    }
    return model;
  };
}

/**
 * The server and the dispatcher with both runners, sharing one event bus and
 * one turn registry: Claude Code turns call this server's `/gate` and `/mcp`.
 * Worktrees go in `data/worktrees` next to the agents folder. One Prolog
 * engine decides for every caller: native turns, `/gate` and agentbus.
 */
export async function startStack(opts: StackOptions): Promise<Stack> {
  const { store, agentsDir } = opts;
  const port = opts.port === 0 ? await freePort() : opts.port;
  const events = new EventBus();
  const turns = new TurnRegistry();
  const cancels = new CancelRegistry();
  const token = newToken();
  const root = dirname(resolve(agentsDir));
  const warn =
    opts.warn ?? ((line: string) => process.stderr.write(`${line}\n`));
  const sources = loadSources(
    opts.eventsConfig ?? join(root, "config", "events.json"),
    opts.env,
  );
  for (const error of sources.errors) warn(error);
  const rulesDir = opts.rulesDir ?? join(root, "rules");
  const { gate, reaches } = prologDeps({
    engine: await PrologEngine.start(),
    rulesDir,
    agentsDir,
    granted: (agent, key) => store.approvals.grantFor(agent, key) !== null,
  });
  const app = createApp({
    store,
    agentsDir,
    token,
    port,
    events,
    turns,
    cancels,
    gate,
    reaches,
    rulesDir,
    webhooks: sources.webhooks,
  });
  const server = await listenLocal(app, port);

  const native = new NativeRunner({
    store,
    gate,
    models: opts.models ?? lazyModels(),
    events,
  });
  const claude = new ClaudeCodeRunner({
    store,
    turns,
    port,
    worktreesDir: defaultWorktreesDir(agentsDir),
    events,
    ...opts.claude,
  });
  const dispatcher = new Dispatcher({
    store,
    agents: (id) => loadAgents(agentsDir).find((a) => a.id === id),
    instantiated: () => instantiatedAgents(agentsDir),
    runners: { provider: native, "claude-code": claude },
    gate,
    events,
    cancels,
    ...(opts.onTurn && { onTurn: opts.onTurn }),
  });
  return {
    dispatcher,
    fireSchedules: (now) =>
      fireDueSchedules(
        { store, agentsDir, events, warn },
        sources.schedules,
        now,
      ),
    port,
    token,
    close: server.close,
  };
}

/** Agents whose `agent.md` says `kind: instantiated`; a broken one counts as static. */
function instantiatedAgents(agentsDir: string): string[] {
  return loadAgents(agentsDir).flatMap((a) => {
    try {
      return a.load().kind === "instantiated" ? [a.id] : [];
    } catch {
      return [];
    }
  });
}
