import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { mcpStdio } from "../adapters/cli/bridge-command.ts";
import {
  type CommandContext,
  cancel,
  external,
  log,
  send,
  UsageError,
  worktrees,
} from "../adapters/cli/commands.ts";
import { gate } from "../adapters/cli/gate-command.ts";
import { models } from "../adapters/cli/models-command.ts";
import { waitNoticesCommand } from "../adapters/cli/notices-command.ts";
import { teams } from "../adapters/cli/teams-command.ts";
import { fsDefinitions } from "../adapters/definitions/definitions.ts";
import { gitWorkspace } from "../adapters/git/workspace.ts";
import type { TraceLimits } from "../adapters/sqlite/gate-store.ts";
import { SqliteStore } from "../adapters/sqlite/sqlite-store.ts";
import { PrologEngine } from "../adapters/swipl/engine.ts";
import type { TaskServiceDeps } from "../core/app/task-service.ts";
import { corePluginRoot } from "../core/domain/plugin-root.ts";
import { adapterRegistry } from "../features/adapter-registry.ts";
import { dryRunCommand } from "../features/feedback/adapters/cli.ts";
import {
  registeredRoots,
  registryFileFor,
} from "../features/plugins/adapters/wiring.ts";
import { prologDeps, startExplainer } from "./deps.ts";
import {
  DEFAULT_PARALLEL,
  DEFAULT_PORT,
  run,
  serve,
  systemClock,
  systemIds,
} from "./run.ts";

/** The features' command lines, each on its own line; empty when none. */
function featureUsage() {
  return [...adapterRegistry.cli.values()]
    .map((c) => `\n  ${c.usage}`)
    .join("");
}

/** The usage text; a function, so the registry is read on use, not at load (ADR 0130). */
export function usage(): string {
  return `usage: pnpm cli <command> [options]

commands:
  send <agent|team:id> "<body>" [--thread <id>]
                                          enqueue a message from the human (team: its lead gets it)
  run [--once] [--parallel <n>]           run agent turns (--once: until idle)
  log [--thread <id>] [--limit <n>]       show messages and gate decisions
  serve [--port <n>] [--parallel <n>]     agent loop + local web server (default port 7777)
        [--url-file <path>]               also write the page URL (with its token) to a file
        [--no-auth]                       no token for the page and API from this machine
        [--claude-bin <path>]             run Claude agents with another binary (page demos)
        [--worktrees <dir>]               where Claude agents' worktrees go (default data/worktrees)
  models                                  providers, models, chains, routers and what each agent uses
  teams [--json]                          teams (lead, members), broken team files, agents in no team${featureUsage()}
  gate explain <agent> '<term>'           evaluate an action against the current rules, read-only
       [--fact <f>]… [--json]             (--fact: a decision fact such as tainted or thread_hops(3))
  gate trace <decision-id> [--json]       the stored proof of a gate decision, as layers and a tree
  cancel <thread>                         stop a thread: its queued and running messages never commit
  external add|list|remove [<name>]       outside Claude sessions that hand agents tasks
           [--port <n>] [--save]          (add prints the token and the claude mcp add command;
                                          --save writes it to data/externals/<name>.token instead)
  external grant|revoke <name>            let it approve and reject actions in its own tasks
           [add ... --can-approve]        (or grant it while adding)
  external trust-answers|untrust-answers <name>
                                          let its relayed answers to questions reach the agent at
                                          once, with no Confirm on the page (ADR 0146)
  external hook <name> [--port <n>]       print the Stop hook that wakes a Claude session on
                                          notices of what it follows (for ~/.claude/settings.json)
  wait-notices <name> [--port <n>]        that hook's command: wait for this session's notices,
                                          print them to stderr and exit 2 (reads the hook's stdin)
  mcp-stdio <name> [--port <n>]           the task tools over stdio as external:<name>, for
                                          Claude Desktop (reads data/externals/<name>.token)
  worktrees [--prune]                     instance worktrees of instantiated Claude agents
                                          (--prune: remove idle ones with nothing new)

options:
  --db <path>       SQLite file (default data/agents.db)
  --agents <dir>    agent folders (default agents/)
  --parallel <n>    turns running at once, never two of one instance (default 4)
  --stall-minutes <n>
                    for run and serve: a task whose message waits unclaimed or runs without
                    progress this long is resumed once, then failed (default 20, 0 = off)
  --trace-max-mb <n>, --trace-max-days <n>
                    how much of the gate's decision traces to keep, by size or age,
                    whichever is reached first (default 200 MB, 30 days; audit rows stay)
  --models <path>   models, chains and routers (default config/models.json)
  --memory <dir>    for run, serve and memory: where agents' notes live (default data/memory)
  --since <time>    for evals scorecard: only tasks created since an ISO date or Nd (7d = a week)
  --suite <s>, --trials <k>, --budget <usd>
                    for evals run: regression (default), capability or holdout; trials per case
                    instead of each case's own; the most the run may spend (default 5)
  --rubric <r>      for evals calibration: only that rubric's judges`;
}

export type MainIO = {
  out: (line: string) => void;
  err: (line: string) => void;
};

const defaultIO: MainIO = {
  out: (line) => console.log(line),
  err: (line) => console.error(line),
};

/** Parses `argv` (without node and script), runs the command, returns the exit code. */
export async function main(
  argv: string[],
  io: MainIO = defaultIO,
): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (e) {
    io.err(`${(e as Error).message}\n\n${usage()}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    // `<feature command> --help` shows that command's own usage.
    const own = command ? adapterRegistry.cli.get(command) : undefined;
    io.out(own ? `usage: pnpm cli ${own.usage.trim()}` : usage());
    return values.help ? 0 : 2;
  }

  // The stdio bridge talks to a running server, never to the database.
  if (command === "mcp-stdio") {
    const [name] = rest;
    if (!name || rest.length > 1) {
      io.err(`error: mcp-stdio needs <name>\n\n${usage()}`);
      return 2;
    }
    let port: number;
    try {
      port = toPort(values.port);
    } catch (e) {
      io.err(`error: ${(e as Error).message}\n\n${usage()}`);
      return 2;
    }
    try {
      await mcpStdio(name, port);
      return 0;
    } catch (e) {
      io.err(`error: ${(e as Error).message}`);
      return 1;
    }
  }

  // The Stop hook's waiter also talks only to the server (ADR 0118).
  if (command === "wait-notices") {
    const [name] = rest;
    if (!name || rest.length > 1) {
      io.err(`error: wait-notices needs <name>\n\n${usage()}`);
      return 2;
    }
    let port: number;
    try {
      port = toPort(values.port);
    } catch (e) {
      io.err(`error: ${(e as Error).message}\n\n${usage()}`);
      return 2;
    }
    return waitNoticesCommand(name, port, {
      err: (text) => process.stderr.write(`${text}\n`),
    });
  }

  // The reaction dry run reads the database read only, with no migration, so
  // it opens no store (ADR 0172).
  if (
    command === "feedback" &&
    rest[0] === "reactions" &&
    rest[1] === "dry-run"
  ) {
    try {
      await dryRunCommand(rest.slice(2), {
        db: values.db,
        model: values.model,
        out: io.out,
      });
      return 0;
    } catch (e) {
      const help = e instanceof UsageError ? `\n\n${usage()}` : "";
      io.err(`error: ${(e as Error).message}${help}`);
      return e instanceof UsageError ? 2 : 1;
    }
  }

  let limits: TraceLimits;
  try {
    limits = traceLimits(values["trace-max-mb"], values["trace-max-days"]);
  } catch (e) {
    io.err(`error: ${(e as Error).message}\n\n${usage()}`);
    return 2;
  }
  const store = new SqliteStore(values.db, limits);
  let registryWarning = "";
  const ctx: CommandContext = {
    store,
    db: values.db,
    agentsDir: values.agents,
    // The registry's plugins too, read when a command asks for definitions, so
    // `send audio.mixer` works as it does on the server (ADR 0154). An unreadable
    // registry loads no plugins and warns once, so core still works, as on the server.
    definitions: fsDefinitions(values.agents, () => {
      try {
        return registeredRoots(
          registryFileFor(values.db),
          corePluginRoot(values.agents).serverRoot,
        );
      } catch (err) {
        const message = (err as Error).message;
        if (message !== registryWarning) io.err(message);
        registryWarning = message;
        return [];
      }
    }),
    out: io.out,
    // Only the server repairs old steps (strip and VACUUM), once it holds the
    // lock (`start` in run.ts); a CLI command must never.
    ...(command === "serve" && {
      repair: () => store.repairSteps(io.err),
    }),
  };
  try {
    switch (command) {
      case "send": {
        const [agent, body] = rest;
        if (!agent || body === undefined || rest.length > 2) {
          throw new UsageError('send needs <agent> "<body>"');
        }
        send(ctx, systemIds, agent, body, values.thread);
        break;
      }
      case "run":
        await run(ctx, {
          once: values.once,
          parallel: toParallel(values.parallel),
          ...(values["stall-minutes"] !== undefined && {
            stallMinutes: toStallMinutes(values["stall-minutes"]),
          }),
          ...(values.models !== undefined && { modelsConfig: values.models }),
          ...(values.memory !== undefined && { memoryDir: values.memory }),
        });
        break;
      case "serve":
        await serve(ctx, {
          port: toPort(values.port),
          parallel: toParallel(values.parallel),
          ...(values["stall-minutes"] !== undefined && {
            stallMinutes: toStallMinutes(values["stall-minutes"]),
          }),
          ...(values["url-file"] !== undefined && {
            urlFile: values["url-file"],
          }),
          ...(values["no-auth"] && { noAuth: true }),
          ...(values["claude-bin"] !== undefined && {
            // The runner spawns it from the agent's worktree.
            claudeBin: resolve(values["claude-bin"]),
          }),
          ...(values.worktrees !== undefined && {
            worktreesDir: values.worktrees,
          }),
          ...(values.memory !== undefined && { memoryDir: values.memory }),
          ...(values.models !== undefined && { modelsConfig: values.models }),
        });
        break;
      case "models":
        models(ctx, systemClock, values.models);
        break;
      case "teams":
        teams(ctx, values.json);
        break;
      case "gate":
        await gate(
          {
            ...ctx,
            // The registry's plugins too, so `gate explain audio.mixer …` works (E6).
            explainer: () =>
              startExplainer(
                values.agents,
                undefined,
                registeredRoots(
                  registryFileFor(values.db),
                  corePluginRoot(values.agents).serverRoot,
                ),
              ),
          },
          rest,
          { json: values.json, facts: values.fact ?? [] },
        );
        break;
      case "log":
        log(ctx, {
          ...(values.thread !== undefined && { thread: values.thread }),
          ...(values.limit !== undefined && { limit: toLimit(values.limit) }),
        });
        break;
      case "cancel": {
        const [thread] = rest;
        if (!thread || rest.length > 1) {
          throw new UsageError("cancel needs <thread>");
        }
        cancel(ctx, thread);
        break;
      }
      case "worktrees":
        worktrees(ctx, { prune: values.prune });
        break;
      case "external": {
        const [action, name] = rest;
        if (!action || rest.length > 2) {
          throw new UsageError(
            "external needs add|list|remove|grant|revoke|hook [<name>]",
          );
        }
        external(
          ctx,
          action,
          name,
          toPort(values.port),
          values.save,
          values["can-approve"],
        );
        break;
      }
      default: {
        // A feature's command (ADR 0128).
        const feature = adapterRegistry.cli.get(command);
        if (!feature) throw new UsageError(`unknown command '${command}'`);
        const code = await feature.run(
          {
            ...ctx,
            json: values.json,
            // --fact is the gate command's, a list; features read single flags.
            flags: { ...values, fact: undefined },
            err: io.err,
            taskDeps: () =>
              taskDeps(store, values.agents, values.db, values.worktrees),
          },
          rest,
        );
        return code ?? 0;
      }
    }
    return 0;
  } catch (e) {
    const help = e instanceof UsageError ? `\n\n${usage()}` : "";
    io.err(`error: ${(e as Error).message}${help}`);
    return e instanceof UsageError ? 2 : 1;
  } finally {
    store.close();
  }
}

/**
 * The task service and the gate of `db` and its registered plugins, for a command
 * that starts tasks. The tasks run in a `serve` on the same database.
 */
async function taskDeps(
  store: SqliteStore,
  agentsDir: string,
  db: string,
  worktreesDir?: string,
): Promise<TaskServiceDeps> {
  const { serverRoot } = corePluginRoot(agentsDir);
  const plugins = registeredRoots(registryFileFor(db), serverRoot);
  const { gate } = prologDeps({
    engine: await PrologEngine.start(),
    rulesDir: join(serverRoot, "rules"),
    agentsDir,
    plugins,
    granted: (agent, key) => store.approvals.grantFor(agent, key) !== null,
  });
  return {
    store,
    gate,
    definitions: fsDefinitions(agentsDir, plugins),
    workspace: gitWorkspace,
    clock: systemClock,
    ids: systemIds,
    ...(worktreesDir !== undefined && { worktreesDir }),
  };
}

export function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      db: { type: "string", default: "data/agents.db" },
      agents: { type: "string", default: "agents" },
      thread: { type: "string" },
      limit: { type: "string" },
      port: { type: "string" },
      parallel: { type: "string" },
      "stall-minutes": { type: "string" },
      "trace-max-mb": { type: "string" },
      "trace-max-days": { type: "string" },
      "url-file": { type: "string" },
      "claude-bin": { type: "string" },
      worktrees: { type: "string" },
      memory: { type: "string" },
      since: { type: "string" },
      stale: { type: "boolean", default: false },
      suite: { type: "string" },
      trials: { type: "string" },
      budget: { type: "string" },
      rubric: { type: "string" },
      target: { type: "string" },
      kind: { type: "string" },
      expected: { type: "string" },
      status: { type: "string" },
      task: { type: "string", multiple: true },
      agent: { type: "string" },
      state: { type: "string" },
      trial: { type: "boolean", default: false },
      "max-running": { type: "string" },
      "max-items": { type: "string" },
      "daily-usd": { type: "string" },
      "task-usd": { type: "string" },
      "dry-run": { type: "boolean", default: false },
      projects: { type: "boolean", default: false },
      all: { type: "boolean", default: false },
      claude: { type: "boolean", default: false },
      models: { type: "string" },
      model: { type: "string" },
      reason: { type: "string" },
      id: { type: "string" },
      json: { type: "boolean", default: false },
      fact: { type: "string", multiple: true },
      workspace: { type: "string", multiple: true },
      force: { type: "boolean", default: false },
      once: { type: "boolean", default: false },
      prune: { type: "boolean", default: false },
      save: { type: "boolean", default: false },
      "can-approve": { type: "boolean", default: false },
      "no-auth": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
}

function toLimit(raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new UsageError(`--limit must be a positive integer, got '${raw}'`);
  }
  return n;
}

function toParallel(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_PARALLEL;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 64) {
    throw new UsageError(`--parallel must be 1-64, got '${raw}'`);
  }
  return n;
}

function toStallMinutes(raw: string): number {
  const n = Number(raw);
  if (raw.trim() === "" || !Number.isInteger(n) || n < 0 || n > 1440) {
    throw new UsageError(`--stall-minutes must be 0-1440, got '${raw}'`);
  }
  return n;
}

/** How much of the gate's traces to keep: `--trace-max-mb` (default 200) and `--trace-max-days` (default 30). */
function traceLimits(
  mb: string | undefined,
  days: string | undefined,
): TraceLimits {
  const positive = (flag: string, raw: string): number => {
    const n = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(n) || n <= 0) {
      throw new UsageError(`--${flag} must be a positive number, got '${raw}'`);
    }
    return n;
  };
  return {
    ...(mb !== undefined && {
      traceMaxBytes: Math.floor(positive("trace-max-mb", mb) * 1024 * 1024),
    }),
    ...(days !== undefined && {
      traceMaxDays: positive("trace-max-days", days),
    }),
  };
}

function toPort(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_PORT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new UsageError(`--port must be 1-65535, got '${raw}'`);
  }
  return n;
}
