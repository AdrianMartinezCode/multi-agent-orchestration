// The command line of `pnpm cli`, read: every option, and what each command takes.
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { UsageError } from "./usage-error.ts";

export const DEFAULT_PORT = 7777;
/** Turns running at once (ADR 0050). */
export const DEFAULT_PARALLEL = 4;

export function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      db: { type: "string", default: "data/agents.db" },
      agents: { type: "string", default: "agentbus/agents" },
      thread: { type: "string" },
      limit: { type: "string" },
      port: { type: "string" },
      parallel: { type: "string" },
      "stall-minutes": { type: "string" },
      "run-approval-usd": { type: "string" },
      "workflow-tool": { type: "string" },
      "channel-tool": { type: "string" },
      "trace-max-mb": { type: "string" },
      "trace-max-days": { type: "string" },
      "url-file": { type: "string" },
      "claude-bin": { type: "string" },
      scope: { type: "string" },
      change: { type: "string" },
      version: { type: "string" },
      worktrees: { type: "string" },
      "sweep-worktrees": { type: "boolean", default: false },
      report: { type: "boolean", default: false },
      restore: { type: "string" },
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
      shape: { type: "string" },
      task: { type: "string", multiple: true },
      agent: { type: "string" },
      state: { type: "string" },
      trial: { type: "boolean", default: false },
      "max-running": { type: "string" },
      "max-items": { type: "string" },
      "daily-usd": { type: "string" },
      "task-usd": { type: "string" },
      "dry-run": { type: "boolean", default: false },
      only: { type: "string", multiple: true },
      skip: { type: "string", multiple: true },
      projects: { type: "boolean", default: false },
      all: { type: "boolean", default: false },
      claude: { type: "boolean", default: false },
      models: { type: "string" },
      model: { type: "string" },
      reason: { type: "string" },
      item: { type: "string" },
      outputs: { type: "string" },
      file: { type: "string" },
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

/** The options of a command line. */
export type CliValues = ReturnType<typeof parse>["values"];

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

/** `--run-approval-usd`, when given. */
function runApproval(raw: string | undefined): {
  runApprovalLimitUsd?: number;
} {
  if (raw === undefined) return {};
  const n = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(n) || n < 0) {
    throw new UsageError(`--run-approval-usd must be 0 or more, got '${raw}'`);
  }
  return { runApprovalLimitUsd: n };
}

/** How much of the gate's traces to keep: `--trace-max-mb` (default 200) and `--trace-max-days` (default 30). */
export function traceLimits(
  mb: string | undefined,
  days: string | undefined,
): { traceMaxBytes?: number; traceMaxDays?: number } {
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

export function toPort(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_PORT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new UsageError(`--port must be 1-65535, got '${raw}'`);
  }
  return n;
}

/** What `send` takes: `<agent> "<body>"`, and the thread when one is named. */
export function sendArguments(rest: string[], thread: string | undefined) {
  const [agent, body] = rest;
  if (!agent || body === undefined || rest.length > 2) {
    throw new UsageError('send needs <agent> "<body>"');
  }
  return { to: agent, body, ...(thread !== undefined && { thread }) };
}

/** What `log` takes. */
export function logOptions(values: CliValues) {
  return {
    ...(values.thread !== undefined && { thread: values.thread }),
    ...(values.limit !== undefined && { limit: toLimit(values.limit) }),
  };
}

/** What `cancel` takes: `<thread>`. */
export function cancelArguments(rest: string[]): string {
  const [thread] = rest;
  if (!thread || rest.length > 1) {
    throw new UsageError("cancel needs <thread>");
  }
  return thread;
}

/** What `external` takes: an action, and the name most of them need. */
export function externalArguments(rest: string[]) {
  const [action, name] = rest;
  if (!action || rest.length > 2) {
    throw new UsageError(
      "external needs add|list|remove|grant|revoke|hook [<name>]",
    );
  }
  return { action, name };
}

/** What `run` takes. */
export function runOptions(values: CliValues) {
  return {
    once: values.once,
    parallel: toParallel(values.parallel),
    ...(values["stall-minutes"] !== undefined && {
      stallMinutes: toStallMinutes(values["stall-minutes"]),
    }),
    ...runApproval(values["run-approval-usd"]),
    ...workflowTool(values["workflow-tool"]),
    ...channelTool(values["channel-tool"]),
    ...(values.models !== undefined && { modelsConfig: values.models }),
    ...(values.memory !== undefined && { memoryDir: values.memory }),
  };
}

/** `--workflow-tool a,b`, `*` (as without it) or `none`. */
function workflowTool(raw: string | undefined): { workflowTool?: string[] } {
  return raw === undefined ? {} : { workflowTool: namedAgents(raw) };
}

/** `--channel-tool a,b`, `*` or `none` (as without it). */
function channelTool(raw: string | undefined): { channelTool?: string[] } {
  return raw === undefined ? {} : { channelTool: namedAgents(raw) };
}

const namedAgents = (raw: string): string[] =>
  raw
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id !== "" && id !== "none");

/** What `serve` takes. */
export function serveOptions(values: CliValues) {
  return {
    port: toPort(values.port),
    parallel: toParallel(values.parallel),
    ...(values["stall-minutes"] !== undefined && {
      stallMinutes: toStallMinutes(values["stall-minutes"]),
    }),
    ...runApproval(values["run-approval-usd"]),
    ...workflowTool(values["workflow-tool"]),
    ...channelTool(values["channel-tool"]),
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
    ...(values["sweep-worktrees"] && { sweepWorktrees: true }),
  };
}

/** Whether `worktrees` was asked for more than one of its actions. */
export function asksManySweepActions(values: CliValues): boolean {
  const { restore } = values;
  const asked = [values.prune, values.report, restore !== undefined];
  return asked.filter(Boolean).length > 1;
}
