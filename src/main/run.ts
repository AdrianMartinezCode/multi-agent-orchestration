import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { DEFAULT_PARALLEL } from "../adapters/in/cli/arguments.ts";
import type { CommandContext } from "../adapters/in/cli/command-context.ts";
import { formatOutcome } from "../adapters/in/cli/turn/turn-line.ts";
import { stopAllProcesses } from "../adapters/out/headless/process.ts";
import {
  closeWithin,
  DRAIN_MS,
  respawn,
  restart,
} from "../adapters/out/system/self-update.ts";
import { lockDatabase } from "../adapters/out/system/server-lock.ts";
import { systemClock } from "../adapters/out/system/system-clock.ts";
import { DEFINITIONS_DIR } from "../core/plugin/domain/model/plugin-root.ts";
import { feedbackGatewaysModule } from "./feedback-gateways.module.ts";
import { registryFileFor } from "./plugin-root.module.ts";
import type { Repositories } from "./repositories.ts";
import { type Stack, startStack } from "./stack.ts";

/** A command's context, and the database `run` and `serve` start the server over. */
export type ServerContext = CommandContext & { store: Repositories };

const POLL_MS = 1000;

/** For demos of the page (ADR 0061): Claude agents run another binary, worktrees live elsewhere. */
export type ClaudeOverrides = { claudeBin?: string; worktreesDir?: string };
/** Another models file (ADR 0062), for demos and tests. */
export type StartOptions = ClaudeOverrides & {
  modelsConfig?: string;
  /** The page needs no token from this machine (ADR 0083). */
  noAuth?: boolean;
  /** Minutes without progress before a task stalls; 0 = off (ADR 0117). */
  stallMinutes?: number;
  /** Above this a workflow run needs an approval; default 10. */
  runApprovalLimitUsd?: number;
  /** Narrows who is offered the `workflow` tool. */
  workflowTool?: readonly string[];
  /** Who is offered the `channel` tool. */
  channelTool?: readonly string[];
  /** Where agents' notes live (ADR 0125); sandboxes pass their own. */
  memoryDir?: string;
  /** Sweep worktrees and branches at start and hourly; it pushes and opens PRs. */
  sweepWorktrees?: boolean;
};

/**
 * A server with no agents folder would run with nothing, so it refuses; the
 * folder an old command names is the one that moved under `agentbus/`.
 */
function checkAgentsDir(agentsDir: string): void {
  const path = resolve(agentsDir);
  if (statSync(path, { throwIfNoEntry: false })?.isDirectory()) return;
  const moved =
    basename(path) === "agents" && basename(dirname(path)) !== DEFINITIONS_DIR;
  throw new Error(
    `no agents folder at ${path}${
      moved
        ? ": core's agents are in agentbus/agents now, so start with --agents agentbus/agents or without --agents"
        : ""
    }`,
  );
}

/**
 * Locks the database for this process (ADR 0099), recovers unfinished claims,
 * then starts the server and the dispatcher. `release` frees the lock; it is
 * also freed when the process exits.
 */
async function start(
  ctx: ServerContext,
  port: number,
  dev: StartOptions = {},
  parallel: number = DEFAULT_PARALLEL,
): Promise<{ stack: Stack; release: () => void }> {
  // Before recover: a second server must not requeue the first one's turns.
  const lock =
    ctx.db !== undefined && ctx.db !== ":memory:" ? lockDatabase(ctx.db) : null;
  const release = () => lock?.release();
  process.once("exit", release);
  try {
    checkAgentsDir(ctx.agentsDir);
    // After the lock, like recover: a second server must not strip or vacuum a
    // database the first one is writing. Synchronous, so the server listens only after it.
    ctx.repair?.();
    return { stack: await recoverAndStart(ctx, port, dev, parallel), release };
  } catch (err) {
    release();
    throw err;
  }
}

function recoverAndStart(
  ctx: ServerContext,
  port: number,
  dev: StartOptions,
  parallel: number,
): Promise<Stack> {
  const recovered = ctx.store.recover();
  if (recovered > 0) ctx.out(`recovered ${recovered} unfinished message(s)`);
  return startStack({
    store: ctx.store,
    agentsDir: ctx.agentsDir,
    port,
    parallel,
    // Only a started server reaches the `claude` command (ADR 0172, 0184).
    ...feedbackGatewaysModule(),
    ...(dev.stallMinutes !== undefined && { stallMinutes: dev.stallMinutes }),
    ...(dev.runApprovalLimitUsd !== undefined && {
      runApprovalLimitUsd: dev.runApprovalLimitUsd,
    }),
    ...(dev.workflowTool && { workflowTool: dev.workflowTool }),
    ...(dev.channelTool && { channelTool: dev.channelTool }),
    ...(dev.noAuth && { noAuth: true }),
    ...(dev.memoryDir !== undefined && { memoryDir: dev.memoryDir }),
    // The registry sits beside the database, so a sandbox's own database has its own (ADR 0154).
    ...(ctx.db !== undefined &&
      ctx.db !== ":memory:" && { pluginsFile: registryFileFor(ctx.db) }),
    // The report and the kept files sit beside the database too.
    ...(dev.sweepWorktrees &&
      ctx.db !== undefined &&
      ctx.db !== ":memory:" && { sweep: { dataDir: dirname(ctx.db) } }),
    onTurn: (o) => ctx.out(formatOutcome(o)),
    ...(dev.modelsConfig !== undefined && { modelsConfig: dev.modelsConfig }),
    claude: {
      ...(dev.claudeBin !== undefined && { bin: dev.claudeBin }),
      ...(dev.worktreesDir !== undefined && { worktreesDir: dev.worktreesDir }),
    },
  });
}

/**
 * Runs turns forever, up to `parallel` at once, firing due schedules each
 * tick and sleeping while the queue is empty. Ctrl-C stops the process.
 */
async function pollForever(
  stack: Stack,
  parallel: number,
  onHeld?: () => Promise<void>,
): Promise<never> {
  for (;;) {
    const { turns, stopped } = await stack.dispatcher.runUntilIdle({
      parallel,
      pollMs: POLL_MS,
      onTick: () => stack.fireSchedules(),
      ...(onHeld && { hold: () => restart.pending !== null }),
    });
    if (stopped === "held" && onHeld) await onHeld();
    if (turns === 0) await systemClock.sleep(POLL_MS);
  }
}

/**
 * Restarts `serve` when asked (ADR 0091): new turns wait, running ones end
 * (or `drainMs` passes; a turn cut off is replayed by the next process),
 * then the server closes, the same command starts again, and this one exits.
 */
function restartWhenAsked(
  ctx: ServerContext,
  stack: Stack,
  release: () => void,
  drainMs = DRAIN_MS,
): () => Promise<void> {
  let done = false;
  const go = async () => {
    if (done) return;
    done = true;
    ctx.out(`restarting: ${restart.pending}`);
    // Never hang here (ADR 0109): the old process must exit for the new one to start.
    const problem = await closeWithin(stack.close);
    if (problem) ctx.out(`restart: the server ${problem}; restarting anyway`);
    // A child left running would race its replayed turn (ADR 0028).
    stopAllProcesses();
    try {
      ctx.store.close();
    } catch (err) {
      ctx.out(`restart: closing the database failed: ${String(err)}`);
    }
    // Before the new process starts, or it finds the database still locked.
    release();
    respawn();
    process.exit(0);
  };
  // The interval is not cleared: the process exits through `go` (ADR 0091).
  systemClock.every(POLL_MS, () => {
    if (restart.overdue(systemClock.now(), drainMs)) {
      ctx.out("restart: running turns did not end in time; restarting anyway");
      void go();
    }
  });
  return go;
}

/**
 * Runs turns: until idle with `once`, else polling forever (Ctrl-C to stop; an
 * interrupted turn is replayed on the next run). Claude Code turns need
 * `/gate` and `/mcp`, so the server runs here too, on a free port with no
 * page URL printed (ADR 0028).
 */
export async function run(
  ctx: ServerContext,
  opts: {
    once?: boolean;
    parallel?: number;
    modelsConfig?: string;
    stallMinutes?: number;
    runApprovalLimitUsd?: number;
    workflowTool?: readonly string[];
    channelTool?: readonly string[];
    memoryDir?: string;
  } = {},
): Promise<void> {
  const parallel = opts.parallel ?? DEFAULT_PARALLEL;
  const { stack, release } = await start(
    ctx,
    0,
    {
      ...(opts.memoryDir !== undefined && { memoryDir: opts.memoryDir }),
      ...(opts.modelsConfig !== undefined && {
        modelsConfig: opts.modelsConfig,
      }),
      ...(opts.stallMinutes !== undefined && {
        stallMinutes: opts.stallMinutes,
      }),
      ...(opts.runApprovalLimitUsd !== undefined && {
        runApprovalLimitUsd: opts.runApprovalLimitUsd,
      }),
      ...(opts.workflowTool && { workflowTool: opts.workflowTool }),
      ...(opts.channelTool && { channelTool: opts.channelTool }),
    },
    parallel,
  );
  try {
    if (opts.once) {
      const { turns, stopped } = await stack.dispatcher.runUntilIdle({
        parallel,
      });
      ctx.out(
        stopped === "paused"
          ? `paused after ${turns} turn(s): the rules do not load (see the error above)`
          : `idle after ${turns} turn(s)`,
      );
      return;
    }
    ctx.out(`running up to ${parallel} turn(s) at once; Ctrl-C to stop`);
    await pollForever(stack, parallel);
  } finally {
    await stack.close();
    release();
  }
}

/**
 * The agent loop and the HTTP server in one process (the only writer, ADR 0018).
 * A new token every start; the printed URL is the way in. With `noAuth` the
 * URL has no token and stays the same across restarts (ADR 0083).
 */
export async function serve(
  ctx: ServerContext,
  opts: { port: number; parallel?: number; urlFile?: string } & StartOptions,
): Promise<void> {
  const parallel = opts.parallel ?? DEFAULT_PARALLEL;
  const { stack, release } = await start(ctx, opts.port, opts, parallel);
  const url = opts.noAuth
    ? `http://127.0.0.1:${stack.port}/`
    : `http://127.0.0.1:${stack.port}/?token=${stack.token}`;
  if (opts.urlFile) {
    // For tools that open the page, such as the browser check (ADR 0056); only we may read it.
    mkdirSync(dirname(opts.urlFile), { recursive: true });
    writeFileSync(opts.urlFile, `${url}\n`, { mode: 0o600 });
  }
  ctx.out(`serving on ${url}`);
  if (opts.noAuth) {
    ctx.out(
      "no token: any process on this machine can use the page and the API (ADR 0083)",
    );
  }
  ctx.out(
    `open that URL in a browser; up to ${parallel} turn(s) at once; Ctrl-C to stop`,
  );
  try {
    await pollForever(stack, parallel, restartWhenAsked(ctx, stack, release));
  } catch (err) {
    await endFailed(ctx, stack, release, err);
  }
}

/**
 * Ends the process after the loop failed for good (ADR 0187). Returning is not
 * enough: the HTTP server and its streams keep the process alive, answering
 * without a database, and systemd restarts only one that exits.
 */
async function endFailed(
  ctx: ServerContext,
  stack: Stack,
  release: () => void,
  err: unknown,
): Promise<never> {
  const why = err instanceof Error ? (err.stack ?? err.message) : String(err);
  ctx.out(`serve failed, exiting: ${why}`);
  const problem = await closeWithin(stack.close);
  if (problem) ctx.out(`serve: the server ${problem}; exiting anyway`);
  stopAllProcesses();
  try {
    ctx.store.close();
  } catch (e) {
    ctx.out(`serve: closing the database failed: ${String(e)}`);
  }
  release();
  process.exit(1);
}
