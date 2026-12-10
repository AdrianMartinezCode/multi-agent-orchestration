import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { feedback } from "../features/feedback/cli.ts";
import { registry } from "../features/registry.ts";
import { defaultMemoryRoot } from "../memory/names.ts";
import { SqliteStore } from "../store.ts";
import { mcpStdio } from "./bridge-command.ts";
import {
  answer,
  approvals,
  type CommandContext,
  cancel,
  decide,
  external,
  log,
  questions,
  send,
  worktrees,
} from "./commands.ts";
import { memory, memoryImport } from "./memory.ts";
import { models } from "./models-command.ts";
import { waitNoticesCommand } from "./notices-command.ts";
import { plan } from "./plan-command.ts";
import { DEFAULT_PARALLEL, DEFAULT_PORT, run, serve } from "./run.ts";
import { teams } from "./teams-command.ts";
import { workflows } from "./workflows-command.ts";

/** The features' command lines, each on its own line; empty when none. */
function featureUsage(): string {
  return [...registry.cli.values()].map((c) => `\n  ${c.usage}`).join("");
}

export const USAGE = `usage: pnpm cli <command> [options]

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
  teams [--json]                          teams (lead, members), broken team files, agents in no team
  workflows [--json]                      workflow folders (owner, files), who attaches them, errors
  plan <task_id> [--json]                 an adaptive run's plan: steps, status, agents, revisions
  feedback [<task_id>] [--json]           feedback on task results: rating, status, outcome
  approvals                               list actions waiting for your approval
  approve <id>                            approve one; the agent is told to retry
  reject <id> [--reason <text>]           reject one; the agent is told why
  cancel <thread>                         stop a thread: its queued and running messages never commit
  questions                               list questions agents asked you
  answer <id> "<text>"                    answer one (an exact option, or free text)
  external add|list|remove [<name>]       outside Claude sessions that hand agents tasks
           [--port <n>] [--save]          (add prints the token and the claude mcp add command;
                                          --save writes it to data/externals/<name>.token instead)
  external grant|revoke <name>            let it approve and reject actions in its own tasks
           [add ... --can-approve]        (or grant it while adding)
  external hook <name> [--port <n>]       print the Stop hook that wakes a Claude session on
                                          notices of what it follows (for ~/.claude/settings.json)
  wait-notices <name> [--port <n>]        that hook's command: wait for this session's notices,
                                          print them to stderr and exit 2 (reads the hook's stdin)
  mcp-stdio <name> [--port <n>]           the task tools over stdio as external:<name>, for
                                          Claude Desktop (reads data/externals/<name>.token)
  worktrees [--prune]                     instance worktrees of instantiated Claude agents
                                          (--prune: remove idle ones with nothing new)
  memory [<agent>] [--json]               agents' notes: a count line per agent, or one agent's
                                          role and project topics (--json: the API view)
  memory import [--agent <id>] [--dry-run]
                                          move the old agents/<id>/memory/MEMORY.md into scoped
                                          imported topics, then delete it (--dry-run: only print)${featureUsage()}

options:
  --db <path>       SQLite file (default data/agents.db)
  --agents <dir>    agent folders (default agents/)
  --parallel <n>    turns running at once, never two of one instance (default 4)
  --stall-minutes <n>
                    for run and serve: a task whose message waits unclaimed or runs without
                    progress this long is resumed once, then failed (default 20, 0 = off)
  --models <path>   models, chains and routers (default config/models.json)
  --memory <dir>    for run, serve and memory: where agents' notes live (default data/memory)`;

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
    io.err(`${(e as Error).message}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    io.out(USAGE);
    return values.help ? 0 : 2;
  }

  // The stdio bridge talks to a running server, never to the database.
  if (command === "mcp-stdio") {
    const [name] = rest;
    if (!name || rest.length > 1) {
      io.err(`error: mcp-stdio needs <name>\n\n${USAGE}`);
      return 2;
    }
    try {
      await mcpStdio(name, toPort(values.port));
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
      io.err(`error: wait-notices needs <name>\n\n${USAGE}`);
      return 2;
    }
    return waitNoticesCommand(name, toPort(values.port), {
      err: (text) => process.stderr.write(`${text}\n`),
    });
  }

  const store = new SqliteStore(values.db);
  const ctx: CommandContext = {
    store,
    db: values.db,
    agentsDir: values.agents,
    out: io.out,
  };
  try {
    switch (command) {
      case "send": {
        const [agent, body] = rest;
        if (!agent || body === undefined || rest.length > 2) {
          throw new UsageError('send needs <agent> "<body>"');
        }
        send(ctx, agent, body, values.thread);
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
        models(ctx, values.models);
        break;
      case "teams":
        teams(ctx, values.json);
        break;
      case "workflows":
        workflows(ctx, values.json);
        break;
      case "plan": {
        const [taskId] = rest;
        if (!taskId || rest.length > 1) {
          throw new UsageError("plan needs <task_id>");
        }
        if (!plan(ctx, taskId, values.json)) {
          io.err(`no plan for ${taskId}`);
          return 1;
        }
        break;
      }
      case "feedback": {
        if (rest.length > 1)
          throw new UsageError("feedback takes at most <task_id>");
        feedback(ctx, {
          ...(rest[0] && { taskId: rest[0] }),
          json: values.json,
        });
        break;
      }
      case "log":
        log(ctx, {
          ...(values.thread !== undefined && { thread: values.thread }),
          ...(values.limit !== undefined && { limit: toLimit(values.limit) }),
        });
        break;
      case "approvals":
        approvals(ctx);
        break;
      case "questions":
        questions(ctx);
        break;
      case "cancel": {
        const [thread] = rest;
        if (!thread || rest.length > 1) {
          throw new UsageError("cancel needs <thread>");
        }
        cancel(ctx, thread);
        break;
      }
      case "answer": {
        const [id, text] = rest;
        if (!id || text === undefined || rest.length > 2) {
          throw new UsageError('answer needs <id> "<text>"');
        }
        answer(ctx, id, text);
        break;
      }
      case "worktrees":
        worktrees(ctx, { prune: values.prune });
        break;
      case "memory": {
        const root = values.memory ?? defaultMemoryRoot();
        if (rest[0] === "import") {
          if (rest.length > 1)
            throw new UsageError("memory import takes no <agent>; use --agent");
          memoryImport(ctx, root, {
            ...(values.agent !== undefined && { agent: values.agent }),
            dryRun: values["dry-run"],
          });
          break;
        }
        if (rest.length > 1)
          throw new UsageError("memory takes at most one <agent>");
        memory(ctx, root, rest[0], values.json);
        break;
      }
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
      case "approve":
      case "reject": {
        const [id] = rest;
        if (!id || rest.length > 1) {
          throw new UsageError(`${command} needs <id>`);
        }
        decide(ctx, id, command === "approve", values.reason);
        break;
      }
      default: {
        // A feature's command (ADR 0128).
        const feature = registry.cli.get(command);
        if (!feature) throw new UsageError(`unknown command '${command}'`);
        await feature.run({ ...ctx, json: values.json }, rest);
      }
    }
    return 0;
  } catch (e) {
    const usage = e instanceof UsageError ? `\n\n${USAGE}` : "";
    io.err(`error: ${(e as Error).message}${usage}`);
    return e instanceof UsageError ? 2 : 1;
  } finally {
    store.close();
  }
}

class UsageError extends Error {}

function parse(argv: string[]) {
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
      "url-file": { type: "string" },
      "claude-bin": { type: "string" },
      worktrees: { type: "string" },
      memory: { type: "string" },
      agent: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      models: { type: "string" },
      reason: { type: "string" },
      json: { type: "boolean", default: false },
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

function toPort(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_PORT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new UsageError(`--port must be 1-65535, got '${raw}'`);
  }
  return n;
}
