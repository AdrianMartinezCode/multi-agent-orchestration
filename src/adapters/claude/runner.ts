import { createHash } from "node:crypto";
import type { ActStore } from "../../core/app/act.ts";
import { type CommitStore, commitTurn } from "../../core/app/commit.ts";
import { releaseOrCancelled } from "../../core/app/runners/release.ts";
import { resumeNote, withNote } from "../../core/app/task-timeout.ts";
import type { OpenTurn, TurnRegistry } from "../../core/app/turns.ts";
import { whenFree } from "../../core/app/when-free.ts";
import type { Agent } from "../../core/domain/agent.ts";
import { contextText } from "../../core/domain/agent-code.ts";
import type { TurnMetrics } from "../../core/domain/metrics.ts";
import type { Envelope } from "../../core/domain/types.ts";
import { withTurnContext } from "../../features/context.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { AgentRunner, TurnResult } from "../../ports/runner.ts";
import type { MessageQueue } from "../../ports/store/queue.ts";
import type { SessionRepo } from "../../ports/store/session.ts";
import type { ThreadQueries } from "../../ports/store/thread.ts";
import { type ProcessExit, runProcess } from "../headless/process.ts";
import { sampleProcess } from "../headless/sample.ts";
import { turnWorkdir } from "../headless/workdir.ts";
import { systemClock } from "../system/clock.ts";
import {
  claudeArgs,
  claudeEnv,
  claudePrompt,
  claudeSystemPrompt,
} from "./args.ts";
import { parseLine, REFUSED } from "./stream.ts";
import { type ClaudeResult, TurnStream } from "./turn-stream.ts";

export const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;

const MISSING_SESSION = "No conversation found with session ID";

/** What the Claude runners read and write: sessions, the turn's commit, task state and the thread's counts. */
export type ClaudeStore = CommitStore &
  ActStore &
  SessionRepo &
  Pick<MessageQueue, "release" | "history"> &
  Pick<ThreadQueries, "threadTurns" | "threadTainted">;

export type ClaudeRunnerDeps = {
  store: ClaudeStore;
  turns: TurnRegistry;
  /** Port of the server that serves `/gate` and `/mcp`. */
  port: number;
  /** Where agent worktrees live, e.g. `data/worktrees`. */
  worktreesDir: string;
  events?: EventPublisher;
  /** Path of the `claude` binary; tests pass a fake. */
  bin?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  /** How often the `claude` process is sampled for memory and CPU (ADR 0053). */
  sampleMs?: number;
};

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : String(e);

/**
 * Runs a `runner: claude-cli` agent's turn as one headless `claude -p` in the
 * agent's worktree (ADR 0008, 0024–0026). Tool calls reach `/gate` through the
 * hook; sends reach `/mcp` and are held in the open turn until the run ends
 * with a successful result, then commit like a native turn.
 */
export class ClaudeCodeRunner implements AgentRunner {
  constructor(private readonly deps: ClaudeRunnerDeps) {}

  async deliver(
    message: Envelope,
    agent: Agent,
    signal?: AbortSignal,
  ): Promise<TurnResult> {
    let turn: OpenTurn | undefined;
    let events: TurnStream | undefined;
    // Before the message is failed or released, so a retry sees the cost.
    const charge = () =>
      whenFree(systemClock, "charge run", () => events?.chargeFailed());
    try {
      // agent.ts too: its context hook (ADR 0084); a broken one fails the turn.
      const loaded = await agent.loadWithCode();
      const { code } = loaded;
      // The features' context for this turn, such as its project notes (ADR 0132).
      const spec = withTurnContext(
        loaded.spec,
        this.deps.store,
        message.thread,
        agent.memoryRoot,
        agent.pluginAgentsOf,
      );
      const context = await contextText(code, spec, message);
      // Per thread for instantiated agents (ADR 0051) and tasks naming a repo (ADR 0073).
      const workdir = turnWorkdir(
        this.deps.store,
        spec,
        message.thread,
        this.deps.worktreesDir,
      );
      turn = this.deps.turns.open({ agent, message, workdir });
      const system = claudeSystemPrompt(spec, workdir);
      const promptHash = sha256(system);
      const session = this.deps.store.getSession(spec.id, message.thread);
      const changed = session !== null && session.promptHash !== promptHash;
      const { exit, result, metrics, stream } = await this.run(turn, {
        args: claudeArgs({
          spec,
          system,
          port: this.deps.port,
          session: session?.id ?? null,
        }),
        input: withNote(
          resumeNote(this.deps.store, message),
          claudePrompt(message, changed ? system : undefined, context),
        ),
        promptHash,
        ...(signal && { signal }),
      });
      events = stream;

      if (exit.code === 0 && !exit.stopped && !exit.error && result?.success) {
        const commit = {
          trigger: message,
          agent: spec.id,
          output: result.text,
          toolCalls: turn.toolCalls,
          outgoing: turn.outgoing,
          questions: turn.questions,
          taskOps: turn.taskOps,
          steps: turn.steps,
          metrics,
          chargedUsd: stream.chargedUsd,
        };
        await whenFree(systemClock, "commit turn", () =>
          commitTurn(this.deps.store, commit, this.deps.events),
        );
        await whenFree(systemClock, "save session", () => stream.saveTotals());
        return { status: "done", output: result.text };
      }
      await charge();
      const error = failure(exit, result);
      if (!exit.stopped && result?.reason === REFUSED) {
        // Retrying would only be refused again (ADR 0178).
        await whenFree(systemClock, "fail turn", () =>
          this.deps.store.fail(message.id, error),
        );
        return { status: "failed", error };
      }
      if (session && error.includes(MISSING_SESSION)) {
        // The transcript is gone; the retry starts a new session.
        await whenFree(systemClock, "clear session", () =>
          this.deps.store.clearSession(spec.id, message.thread),
        );
      }
      return await this.release(message, error, exit.timedOut);
    } catch (err) {
      await charge();
      return await this.release(message, errorMessage(err));
    } finally {
      // Drops held sends of a turn that did not commit; the token stops working.
      if (turn) this.deps.turns.close(turn.token);
    }
  }

  private async run(
    turn: OpenTurn,
    opts: {
      args: string[];
      input: string;
      promptHash: string;
      signal?: AbortSignal;
    },
  ): Promise<{
    exit: ProcessExit;
    result: ClaudeResult | undefined;
    metrics: TurnMetrics;
    stream: TurnStream;
  }> {
    const stream = new TurnStream(turn, this.deps, opts.promptHash);
    let stopSampling = () => {};
    const exit = await runProcess({
      bin: this.deps.bin ?? "claude",
      args: opts.args,
      cwd: turn.workdir,
      env: claudeEnv(this.deps.env ?? process.env, turn.token),
      input: opts.input,
      timeoutMs: this.deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      ...(opts.signal && { signal: opts.signal }),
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
    return { exit, result: stream.result, metrics: stream.finish(), stream };
  }

  private release(
    message: Envelope,
    error: string,
    timedOut?: boolean,
  ): Promise<TurnResult> {
    // Cancelled while running (ADR 0058), or back to the queue.
    return whenFree(systemClock, "release turn", () =>
      releaseOrCancelled(this.deps.store, message, error, {
        ...(timedOut && { timedOut }),
      }),
    );
  }
}

/** Why a run did not commit, in the most useful words available. */
export function failure(
  exit: ProcessExit,
  result: ClaudeResult | undefined,
): string {
  if (exit.stopped) return exit.stopped;
  if (exit.error) return exit.error;
  if (result && !result.success) {
    return (
      result.errors.join("; ") || result.text || "claude reported an error"
    );
  }
  const tail = exit.stderr ? `: ${exit.stderr.split("\n").at(-1)}` : "";
  return result
    ? `claude exited with code ${exit.code}${tail}`
    : `claude ended without a result (exit ${exit.code})${tail}`;
}
