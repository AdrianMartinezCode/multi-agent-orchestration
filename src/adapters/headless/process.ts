import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";

export type ProcessExit = {
  code: number | null;
  /** Set when we stopped the process: a timeout or a `stop(reason)` call. */
  stopped?: string;
  /** Set when the stop was our own timer (ADR 0116). */
  timedOut?: true;
  /** The last part of stderr, for error messages. */
  stderr: string;
  /** Set when the process could not start or a line handler threw. */
  error?: string;
};

const STDERR_TAIL = 2000;

/** Children still running, so a shutdown can stop them (they ignore our SIGINT). */
const live = new Set<ChildProcess>();

/** Sends SIGTERM to every child still running. Returns how many there were. */
export function stopAllProcesses(): number {
  for (const child of live) child.kill("SIGTERM");
  return live.size;
}

/**
 * Runs `bin args` with `input` on stdin, calling `onLine` for each stdout line.
 * `onLine` gets a `stop(reason)` to end the run early. Never rejects.
 */
export function runProcess(opts: {
  bin: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  input: string;
  timeoutMs: number;
  onLine: (line: string, stop: (reason: string) => void) => void;
  /** Called once the child has a pid (ADR 0053: sampling). */
  onSpawn?: (pid: number) => void;
  /** Stops the child when aborted, with the abort reason (ADR 0058). */
  signal?: AbortSignal;
}): Promise<ProcessExit> {
  return new Promise((done) => {
    const child = spawn(opts.bin, opts.args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    live.add(child);
    if (child.pid !== undefined) opts.onSpawn?.(child.pid);
    let stderr = "";
    let stopped: string | undefined;
    let error: string | undefined;
    const stop = (reason: string) => {
      stopped ??= reason;
      child.kill("SIGTERM");
    };
    const onAbort = () =>
      stop(
        opts.signal?.reason instanceof Error
          ? opts.signal.reason.message
          : "aborted",
      );
    if (opts.signal?.aborted) onAbort();
    else opts.signal?.addEventListener("abort", onAbort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      // Only when nothing else stopped the child first.
      timedOut = stopped === undefined;
      stop(`timed out after ${Math.round(opts.timeoutMs / 1000)}s`);
    }, opts.timeoutMs);

    child.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-STDERR_TAIL);
    });
    createInterface({ input: child.stdout }).on("line", (line) => {
      try {
        opts.onLine(line, stop);
      } catch (e) {
        error ??= e instanceof Error ? e.message : String(e);
        stop(error);
      }
    });
    child.stdin.on("error", () => {}); // the child may exit before reading
    child.stdin.end(opts.input);

    child.on("error", (e) => {
      error ??= e.message;
    });
    child.on("close", (code) => {
      live.delete(child);
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      done({
        code,
        stderr: stderr.trim(),
        ...(stopped !== undefined && { stopped }),
        ...(timedOut && { timedOut: true as const }),
        ...(error !== undefined && { error }),
      });
    });
  });
}
