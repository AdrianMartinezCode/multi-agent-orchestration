import { createHash } from "node:crypto";
import type { Agent } from "../agent.ts";
import { commitTurn } from "../commit.ts";
import type { EventBus } from "../events.ts";
import { MetricsTracker, type TurnMetrics, throttle } from "../metrics.ts";
import {
  type AgentRunner,
  releaseOrCancelled,
  type TurnResult,
} from "../runner.ts";
import type { TurnStep } from "../steps.ts";
import type { Store } from "../store.ts";
import { type OpenTurn, TASK_PREFIX, type TurnRegistry } from "../turns.ts";
import type { Envelope } from "../types.ts";
import {
  claudeArgs,
  claudeEnv,
  claudePrompt,
  claudeSystemPrompt,
} from "./args.ts";
import { type ProcessExit, runProcess } from "./process.ts";
import { sampleProcess } from "./sample.ts";
import { type ClaudeEvent, parseLine } from "./stream.ts";
import { ensureWorktree } from "./worktree.ts";

export const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;

const MISSING_SESSION = "No conversation found with session ID";

export type ClaudeRunnerDeps = {
  store: Store;
  turns: TurnRegistry;
  /** Port of the server that serves `/gate` and `/mcp`. */
  port: number;
  /** Where agent worktrees live, e.g. `data/worktrees`. */
  worktreesDir: string;
  events?: EventBus;
  /** Path of the `claude` binary; tests pass a fake. */
  bin?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  /** How often the `claude` process is sampled for memory and CPU (ADR 0053). */
  sampleMs?: number;
};

/** Context windows learned from result lines, by model, for the next turns' live view. */
const knownWindows = new Map<string, number>();

type Result = Extract<ClaudeEvent, { kind: "result" }>;

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : String(e);

/**
 * Runs a `route: claude-code` agent's turn as one headless `claude -p` in the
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
    try {
      const spec = agent.load();
      if (!spec.workspace)
        throw new Error(`agent '${spec.id}' has no workspace`);
      // An instantiated agent works in one worktree per thread (ADR 0051).
      const workdir = ensureWorktree(
        spec.id,
        spec.workspace,
        this.deps.worktreesDir,
        spec.kind === "instantiated" ? message.thread : undefined,
      );
      turn = this.deps.turns.open({ agent, message, workdir });
      const system = claudeSystemPrompt(spec, workdir);
      const promptHash = sha256(system);
      const session = this.deps.store.getSession(spec.id, message.thread);
      const changed = session !== null && session.promptHash !== promptHash;
      const { exit, result, metrics } = await this.run(turn, {
        args: claudeArgs({
          spec,
          system,
          port: this.deps.port,
          session: session?.id ?? null,
        }),
        input: claudePrompt(message, changed ? system : undefined),
        promptHash,
        ...(signal && { signal }),
      });

      resolveParents(turn);
      if (exit.code === 0 && !exit.stopped && !exit.error && result?.success) {
        commitTurn(
          this.deps.store,
          {
            trigger: message,
            agent: spec.id,
            output: result.text,
            toolCalls: turn.toolCalls,
            outgoing: turn.outgoing,
            questions: turn.questions,
            taskOps: turn.taskOps,
            steps: turn.steps,
            metrics,
          },
          this.deps.events,
        );
        return { status: "done", output: result.text };
      }
      const error = failure(exit, result);
      if (session && error.includes(MISSING_SESSION)) {
        // The transcript is gone; the retry starts a new session.
        this.deps.store.clearSession(spec.id, message.thread);
      }
      return this.release(message, error);
    } catch (err) {
      return this.release(message, errorMessage(err));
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
    result: Result | undefined;
    metrics: TurnMetrics;
  }> {
    const { store, events } = this.deps;
    const { message } = turn;
    const agentId = turn.agent.id;
    let result: Result | undefined;
    let mainModel: string | undefined;
    const tracker = new MetricsTracker();
    const live = throttle(
      () =>
        events?.emit({
          type: "turn_metrics",
          agent: agentId,
          messageId: message.id,
          metrics: tracker.snapshot(),
        }),
      1000,
    );
    let stopSampling = () => {};
    // Rounds are counted per agent, and per subagent (keyed by parent).
    const rounds = new Map<string, number>();
    const lastMessage = new Map<string, string>();

    const exit = await runProcess({
      bin: this.deps.bin ?? "claude",
      args: opts.args,
      cwd: turn.workdir,
      env: claudeEnv(this.deps.env ?? process.env, turn.token),
      input: opts.input,
      timeoutMs: this.deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      ...(opts.signal && { signal: opts.signal }),
      onSpawn: (pid) => {
        stopSampling = sampleProcess(pid, this.deps.sampleMs ?? 2000, (s) => {
          tracker.sample(s.rssBytes, s.cpuSeconds);
          live.call();
        });
      },
      onLine: (line, stop) => {
        const event = parseLine(line);
        if (!event) return;
        if (event.kind === "init") {
          // The session now knows the current prompt (from the flag or the message).
          store.saveSession(agentId, message.thread, {
            id: event.sessionId,
            promptHash: opts.promptHash,
          });
          if (event.agentbus !== "connected") {
            stop(`agentbus MCP server is ${event.agentbus ?? "missing"}`);
          }
        } else if (event.kind === "task_started") {
          turn.tasks.set(event.taskId, event.toolUseId);
        } else if (event.kind === "assistant") {
          const { parent } = event;
          if (!parent && event.model && !mainModel) {
            mainModel = event.model;
            const window = knownWindows.get(mainModel);
            if (window !== undefined) tracker.end({ contextWindow: window });
          }
          if (event.usage) {
            tracker.reply(event.messageId, event.usage, !parent);
            live.call();
          }
          const key = parent ?? "";
          const sameReply = (s: TurnStep) =>
            s.kind === "model_call" && s.parent === parent;
          // One API reply arrives as several lines with the same message id.
          if (event.messageId !== lastMessage.get(key)) {
            lastMessage.set(key, event.messageId);
            const round = (rounds.get(key) ?? 0) + 1;
            rounds.set(key, round);
            const tag = parent ? { parent } : {};
            events?.emit({
              type: "model_call",
              agent: agentId,
              messageId: message.id,
              round,
              ...tag,
            });
            turn.steps.push({ kind: "model_call", round, ...tag });
          }
          // Text blocks of one reply may arrive on several lines.
          const step = turn.steps.findLast(sameReply);
          if (event.text && step?.kind === "model_call") {
            step.text = step.text ? `${step.text}\n${event.text}` : event.text;
          }
        } else {
          result = event;
          endMetrics(tracker, event, mainModel);
        }
      },
    });
    stopSampling();
    live.flush();
    return { exit, result, metrics: tracker.snapshot() };
  }

  private release(message: Envelope, error: string): TurnResult {
    // Cancelled while running (ADR 0058), or back to the queue.
    return releaseOrCancelled(this.deps.store, message, error);
  }
}

/**
 * A subagent's tool call reaches `/gate` with the subagent's task id. When the
 * hook ran before the runner read the `task_started` line, the step holds
 * `task:<id>`; the stream has said which tool call started it by now.
 */
function resolveParents(turn: OpenTurn): void {
  for (const step of turn.steps) {
    if (step.parent?.startsWith(TASK_PREFIX)) {
      const id = step.parent.slice(TASK_PREFIX.length);
      step.parent = turn.tasks.get(id) ?? step.parent;
    }
  }
}

/**
 * The result line's totals over every model (subagents included), its cost
 * and time, and the main model's context window, remembered for next turns.
 */
function endMetrics(
  tracker: MetricsTracker,
  result: Result,
  mainModel: string | undefined,
): void {
  const models = Object.entries(result.models);
  for (const [model, m] of models) {
    if (m.contextWindow !== undefined) knownWindows.set(model, m.contextWindow);
  }
  const main = mainModel ? result.models[mainModel] : undefined;
  const window =
    main?.contextWindow ??
    Math.max(0, ...models.map(([, m]) => m.contextWindow ?? 0));
  const sum = (k: "input" | "cached" | "output") =>
    models.reduce((n, [, m]) => n + m[k], 0);
  tracker.end({
    ...(models.length > 0 && {
      input: sum("input"),
      cached: sum("cached"),
      output: sum("output"),
    }),
    ...(window > 0 && { contextWindow: window }),
    ...(result.costUsd !== undefined && { costUsd: result.costUsd }),
    ...(result.durationMs !== undefined && { durationMs: result.durationMs }),
  });
}

/** Why a run did not commit, in the most useful words available. */
function failure(exit: ProcessExit, result: Result | undefined): string {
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
