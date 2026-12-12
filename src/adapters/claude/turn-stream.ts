// What a Claude turn's events do, for both runners (ADR 0068): the CLI
// runner reads them from stream-json lines, the SDK runner from query().

import { type OpenTurn, TASK_PREFIX } from "../../core/app/turns.ts";
import { MetricsTracker, type TurnMetrics } from "../../core/domain/metrics.ts";
import type { TurnStep } from "../../core/domain/steps.ts";
import { taskIdOf } from "../../core/domain/task.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { SessionRepo } from "../../ports/store/session.ts";
import type { Repositories } from "../../ports/store/store.ts";
import type { ClaudeEvent } from "./stream.ts";
import { throttle } from "./throttle.ts";

export type ClaudeResult = Extract<ClaudeEvent, { kind: "result" }>;

/** Context windows learned from results, by model, for the next turns' live view. */
const knownWindows = new Map<string, number>();

/**
 * Follows one turn's events: saves the session on init, records model calls
 * as steps and live events, tracks metrics, maps subagent task ids to the
 * tool calls that started them, and logs subagents of a task's run as task
 * events (ADR 0064).
 */
export class TurnStream {
  readonly tracker = new MetricsTracker(Date.now);
  result: ClaudeResult | undefined;
  private mainModel: string | undefined;
  private readonly live: ReturnType<typeof throttle>;
  // Rounds are counted per agent, and per subagent (keyed by parent).
  private readonly rounds = new Map<string, number>();
  private readonly lastMessage = new Map<string, string>();
  private readonly subagentTypes = new Map<string, string>();
  private readonly taskId: string | null;

  constructor(
    private readonly turn: OpenTurn,
    private readonly deps: {
      store: Pick<SessionRepo, "saveSession"> & Pick<Repositories, "tasks">;
      events?: EventPublisher;
    },
    private readonly promptHash: string,
  ) {
    const { message } = turn;
    this.taskId = taskIdOf(message.thread);
    this.live = throttle(
      () =>
        deps.events?.emit({
          type: "turn_metrics",
          agent: turn.agent.id,
          messageId: message.id,
          metrics: this.tracker.snapshot(),
        }),
      1000,
    );
  }

  /** Memory and CPU of the `claude` process (ADR 0053). */
  sample(rssBytes: number, cpuSeconds: number): void {
    this.tracker.sample(rssBytes, cpuSeconds);
    this.live.call();
  }

  /** Handles one event; `stop` ends the run with a reason. */
  handle(event: ClaudeEvent, stop: (reason: string) => void): void {
    const { store, events } = this.deps;
    const { turn } = this;
    const agentId = turn.agent.id;
    if (event.kind === "init") {
      // The session now knows the current prompt (from the flag or the message).
      store.saveSession(agentId, turn.message.thread, {
        id: event.sessionId,
        promptHash: this.promptHash,
      });
      if (event.agentbus !== "connected") {
        stop(`agentbus MCP server is ${event.agentbus ?? "missing"}`);
      }
    } else if (event.kind === "task_started") {
      turn.tasks.set(event.taskId, event.toolUseId);
      if (event.type) this.subagentTypes.set(event.taskId, event.type);
      this.taskEvent("subagent.started", {
        subagent: event.type ?? "subagent",
        toolUseId: event.toolUseId,
        ...(event.description && { description: event.description }),
      });
    } else if (event.kind === "task_done") {
      this.taskEvent("subagent.done", {
        subagent: this.subagentTypes.get(event.taskId) ?? "subagent",
        status: event.status,
        ...(turn.tasks.get(event.taskId) && {
          toolUseId: turn.tasks.get(event.taskId),
        }),
        ...(event.summary && { summary: event.summary }),
      });
    } else if (event.kind === "assistant") {
      this.assistant(event, events);
    } else {
      this.result = event;
      endMetrics(this.tracker, event, this.mainModel);
    }
  }

  /** Flushes live metrics and returns what the turn used. */
  finish(): TurnMetrics {
    this.live.flush();
    resolveParents(this.turn);
    return this.tracker.snapshot();
  }

  private assistant(
    event: Extract<ClaudeEvent, { kind: "assistant" }>,
    events: EventPublisher | undefined,
  ): void {
    const { turn, tracker } = this;
    const { parent } = event;
    if (!parent && event.model && !this.mainModel) {
      this.mainModel = event.model;
      const window = knownWindows.get(this.mainModel);
      if (window !== undefined) tracker.end({ contextWindow: window });
    }
    if (event.usage) {
      tracker.reply(event.messageId, event.usage, !parent);
      this.live.call();
    }
    const key = parent ?? "";
    const sameReply = (s: TurnStep) =>
      s.kind === "model_call" && s.parent === parent;
    // One API reply arrives as several lines with the same message id.
    if (event.messageId !== this.lastMessage.get(key)) {
      this.lastMessage.set(key, event.messageId);
      const round = (this.rounds.get(key) ?? 0) + 1;
      this.rounds.set(key, round);
      const tag = parent ? { parent } : {};
      events?.emit({
        type: "model_call",
        agent: turn.agent.id,
        messageId: turn.message.id,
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
  }

  private taskEvent(
    type: "subagent.started" | "subagent.done",
    data: Record<string, unknown>,
  ): void {
    if (!this.taskId) return;
    this.deps.store.tasks.append(this.taskId, type, {
      agent: this.turn.agent.id,
      ...data,
    });
  }
}

/**
 * A subagent's tool call reaches the gate with the subagent's task id. When the
 * hook ran before the runner read the `task_started` event, the step holds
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
 * The result's totals over every model (subagents included), its cost and
 * time, and the main model's context window, remembered for next turns.
 */
function endMetrics(
  tracker: MetricsTracker,
  result: ClaudeResult,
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
