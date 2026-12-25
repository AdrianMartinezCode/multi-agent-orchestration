import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { commitTurn } from "../../core/app/commit.ts";
import { releaseOrCancelled } from "../../core/app/runners/release.ts";
import { resumeNote, withNote } from "../../core/app/task-timeout.ts";
import type { OpenTurn, TurnRegistry } from "../../core/app/turns.ts";
import { whenFree } from "../../core/app/when-free.ts";
import type { Agent } from "../../core/domain/agent.ts";
import { contextText } from "../../core/domain/agent-code.ts";
import type { Envelope } from "../../core/domain/types.ts";
import { withTurnContext } from "../../features/context.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { AgentRunner, TurnResult } from "../../ports/runner.ts";
import { type ClaudeStore, DEFAULT_TIMEOUT_MS } from "../claude/runner.ts";
import { type ProcessExit, runProcess } from "../headless/process.ts";
import { sampleProcess } from "../headless/sample.ts";
import { turnWorkdir } from "../headless/workdir.ts";
import { systemClock } from "../system/clock.ts";
import {
  antigravityArgs,
  antigravityEnv,
  antigravityInput,
  antigravityPrompt,
  antigravitySystemPrompt,
} from "./args.ts";
import { diagnose } from "./diagnose.ts";
import { type RunFiles, removeRunFiles, writeRunFiles } from "./run-files.ts";
import { parseLine } from "./stream.ts";
import { AgyTurnStream } from "./turn-stream.ts";

const DEFAULT_TOOL_WAIT_MS = 35_000;
/** Over agy's own limit on the hook. */
const PREFLIGHT_TIMEOUT_MS = 30_000;
/** A tool name the gate does not know, so it must deny it. */
const PREFLIGHT_TOOL = "agentbus_preflight";

export type AntigravityRunnerDeps = {
  store: ClaudeStore;
  turns: TurnRegistry;
  /** Port of the server that serves `/gate/antigravity` and `/mcp`. */
  port: number;
  /** Where agent worktrees live. */
  worktreesDir: string;
  events?: EventPublisher;
  /** Path of the `agy` binary; tests pass a fake. */
  bin?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  /** How often the `agy` process is sampled for memory and CPU (ADR 0053). */
  sampleMs?: number;
  /** The home folder whose `.gemini` agy reads. */
  home?: string;
  toolWaitMs?: number;
};

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : String(e);

/**
 * A config file agy would load beside ours. Its hook runs too, and can let a
 * command run when ours crashes. Only existence is tested; a link counts.
 */
function foreignConfig(workdir: string, home: string): string | undefined {
  return [
    join(workdir, ".agents", "hooks.json"),
    join(workdir, ".agents", "plugins"),
    join(workdir, ".agents", "mcp_config.json"),
    join(home, ".gemini", "config", "hooks.json"),
  ].find((path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined);
}

/**
 * Runs a `runner: antigravity-cli` agent's turn as one headless `agy --print=`
 * in the agent's worktree, with the same contract as `ClaudeCodeRunner`. It
 * fails closed: a turn whose tool calls the gate did not all allow is stopped,
 * commits nothing and is not retried.
 */
export class AntigravityRunner implements AgentRunner {
  constructor(private readonly deps: AntigravityRunnerDeps) {}

  async deliver(
    message: Envelope,
    agent: Agent,
    signal?: AbortSignal,
  ): Promise<TurnResult> {
    let turn: OpenTurn | undefined;
    let runDir: string | undefined;
    try {
      const { store, worktreesDir, port } = this.deps;
      const env = this.deps.env ?? process.env;
      const loaded = await agent.loadWithCode();
      const spec = withTurnContext(
        loaded.spec,
        store,
        message.thread,
        agent.memoryRoot,
        agent.pluginAgentsOf,
      );
      const context = await contextText(loaded.code, spec, message);
      const workdir = turnWorkdir(store, spec, message.thread, worktreesDir);
      const foreign = foreignConfig(
        workdir,
        this.deps.home ?? env.HOME ?? homedir(),
      );
      if (foreign) {
        return await this.fail(
          message,
          `refusing to start agy: ${foreign} exists`,
        );
      }

      turn = this.deps.turns.open({ agent, message, workdir });
      const files = writeRunFiles({ port, token: turn.token });
      runDir = files.dir;
      await this.preflight(turn, files, signal);

      const system = antigravitySystemPrompt(spec, workdir);
      const promptHash = sha256(system);
      const session = store.getSession(spec.id, message.thread);
      const changed = session !== null && session.promptHash !== promptHash;
      const stream = new AgyTurnStream(turn, this.deps, {
        files,
        promptHash,
        model: spec.model,
        toolWaitMs: this.deps.toolWaitMs ?? DEFAULT_TOOL_WAIT_MS,
      });
      let stopSampling = () => {};
      const bin = this.deps.bin ?? "agy";
      const exit = await runProcess({
        bin,
        args: antigravityArgs({
          spec,
          dir: files.dir,
          session: session?.id ?? null,
        }),
        cwd: workdir,
        env: antigravityEnv(env, turn.token),
        input: antigravityInput(
          withNote(
            resumeNote(store, message),
            antigravityPrompt(
              message,
              !session || changed ? { system, changed } : undefined,
              context,
            ),
          ),
        ),
        timeoutMs: this.deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        ...(signal && { signal }),
        onSpawn: (pid) => {
          stopSampling = sampleProcess(pid, this.deps.sampleMs ?? 2000, (s) =>
            stream.sample(s.rssBytes, s.cpuSeconds),
          );
        },
        onLine: (line, stop) => {
          const event = parseLine(line);
          if (event) stream.handle(event, stop);
        },
      });
      stopSampling();
      const metrics = stream.finish();

      if (stream.violation) return await this.fail(message, stream.violation);
      const { result } = stream;
      let error = failure(exit, result);
      if (error === undefined && result) {
        const held =
          turn.outgoing.length + turn.questions.length + turn.taskOps.length;
        // agy reports a refused tool turn as an empty success.
        if (result.response.trim() || (held && !exit.stderr)) {
          const commit = {
            trigger: message,
            agent: spec.id,
            output: result.response,
            toolCalls: turn.toolCalls,
            outgoing: turn.outgoing,
            questions: turn.questions,
            taskOps: turn.taskOps,
            steps: turn.steps,
            metrics,
          };
          await whenFree(systemClock, "commit turn", () =>
            commitTurn(store, commit, this.deps.events),
          );
          return { status: "done", output: result.response };
        }
        error = `agy returned an empty response${tail(exit)}`;
      }
      error ??= "agy failed";
      const permanent = await diagnose({
        bin,
        cwd: workdir,
        env,
        exit,
        result,
        sawInit: stream.sawInit,
        error,
        ...(signal && { signal }),
      });
      if (permanent) return await this.fail(message, permanent);
      if (session && !stream.sawInit && !signal?.aborted) {
        // The conversation may be gone; the retry starts a new one.
        await whenFree(systemClock, "clear session", () =>
          store.clearSession(spec.id, message.thread),
        );
      }
      return await this.release(message, error, exit.timedOut);
    } catch (err) {
      return await this.release(message, errorMessage(err));
    } finally {
      // Drops held sends of a turn that did not commit; the token stops working.
      if (turn) this.deps.turns.close(turn.token);
      // It holds the token.
      if (runDir) removeRunFiles(runDir);
    }
  }

  /**
   * Runs the hook as agy will, on a call that must be denied. A hook that
   * cannot reach us denies too, so the server must also have seen the call.
   * Throws otherwise, before agy starts.
   */
  private async preflight(
    turn: OpenTurn,
    files: RunFiles,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    let out = "";
    const exit = await runProcess({
      bin: "sh",
      args: ["-c", files.command],
      cwd: turn.workdir,
      env: antigravityEnv(this.deps.env ?? process.env, turn.token),
      input: JSON.stringify({
        toolCall: { id: "preflight", name: PREFLIGHT_TOOL, args: {} },
        cwd: turn.workdir,
      }),
      timeoutMs: PREFLIGHT_TIMEOUT_MS,
      ...(signal && { signal }),
      onLine: (line) => {
        out += line;
      },
    });
    // Not one of the stream's calls: the ledger starts empty.
    const seen = turn.hookCalls.splice(0);
    const denied =
      exit.code === 0 &&
      !exit.stopped &&
      !exit.error &&
      (JSON.parse(out) as { decision?: unknown }).decision === "deny" &&
      seen.length === 1 &&
      seen[0]?.tool === PREFLIGHT_TOOL &&
      seen[0]?.decision === "deny";
    if (!denied) {
      throw new Error(
        `the gate hook preflight failed: ${exit.stopped ?? exit.error ?? (out || exit.stderr)}`,
      );
    }
  }

  /** For good: a retry would meet the same, or repeat what was not allowed. */
  private async fail(message: Envelope, error: string): Promise<TurnResult> {
    // Cancelled while running (ADR 0058) stays cancelled.
    if (this.deps.store.get(message.id)?.status !== "claimed") {
      return this.release(message, error);
    }
    await whenFree(systemClock, "fail turn", () =>
      this.deps.store.fail(message.id, error),
    );
    return { status: "failed", error };
  }

  private release(
    message: Envelope,
    error: string,
    timedOut?: boolean,
  ): Promise<TurnResult> {
    return whenFree(systemClock, "release turn", () =>
      releaseOrCancelled(this.deps.store, message, error, {
        ...(timedOut && { timedOut }),
      }),
    );
  }
}

const tail = (exit: ProcessExit) =>
  exit.stderr ? `: ${exit.stderr.split("\n").at(-1)}` : "";

/** Why a run cannot commit; undefined for a successful one. */
function failure(
  exit: ProcessExit,
  result: AgyTurnStream["result"],
): string | undefined {
  if (exit.stopped) return exit.stopped;
  if (exit.error) return exit.error;
  if (result && !result.success) {
    return result.error || result.response || `agy reported ${result.status}`;
  }
  if (!result) {
    return `agy ended without a result (exit ${exit.code})${tail(exit)}`;
  }
  if (exit.code !== 0) return `agy exited with code ${exit.code}${tail(exit)}`;
  return undefined;
}
