// The reaction reader on the `claude` CLI (ADR 0172): one print-mode call per
// message, with no tools, no settings, no MCP and no session kept, run in an
// empty directory so no hook of the human's or of this repo can fire. At most
// one call runs at a time. It never throws: a failure is an empty reading.

import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPrompt, parseReading, RUBRIC } from "../app/reader.ts";
import type {
  ReactionReader,
  ReaderInput,
  ReaderOutput,
} from "../ports/reader.ts";

export const READ_TIMEOUT_MS = 30_000;

export type Runner = (
  file: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; timeout: number },
) => Promise<{ stdout: string }>;

export const execRunner: Runner = (file, args, opts) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      { ...opts, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve({ stdout })),
    );
    // Nothing is sent on stdin; closing it keeps the CLI from waiting for it.
    child.stdin?.end();
  });

const NO_READING: ReaderOutput = { reading: null, costUsd: null };

/** The arguments of the call: nothing the CLI could load or run is left on. */
export function claudeArgs(input: ReaderInput): string[] {
  return [
    "-p",
    buildPrompt(input),
    "--model",
    input.model,
    "--effort",
    "low",
    "--tools",
    "",
    "--system-prompt",
    RUBRIC,
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--output-format",
    "json",
  ];
}

const DROPPED = /^(AGENTBUS_|CLAUDECODE$|CLAUDE_CODE_SESSION_ID$)/;

/** The environment of the call: the base without the caller's session and agentbus variables. */
export function readerEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) if (!DROPPED.test(k)) env[k] = v;
  return env;
}

/** Calls wait for the one before them, whether it worked or not. */
let chain: Promise<unknown> = Promise.resolve();

async function readOnce(
  run: Runner,
  env: NodeJS.ProcessEnv,
  input: ReaderInput,
): Promise<ReaderOutput> {
  let cwd: string | undefined;
  try {
    cwd = await mkdtemp(join(tmpdir(), "agentbus-reader-"));
    const { stdout } = await run("claude", claudeArgs(input), {
      cwd,
      env: readerEnv(env),
      timeout: READ_TIMEOUT_MS,
    });
    const envelope: unknown = JSON.parse(stdout);
    if (typeof envelope !== "object" || envelope === null) return NO_READING;
    const { result, total_cost_usd: cost } = envelope as Record<
      string,
      unknown
    >;
    const costUsd = typeof cost === "number" ? cost : null;
    if (typeof result !== "string") return { reading: null, costUsd };
    return { reading: parseReading(result, input), costUsd };
  } catch {
    return NO_READING;
  } finally {
    if (cwd) await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

export function createClaudeReader(
  run: Runner = execRunner,
  env: NodeJS.ProcessEnv = process.env,
): ReactionReader {
  return {
    read(input) {
      const next = chain.then(() => readOnce(run, env, input));
      chain = next;
      return next;
    },
  };
}
