// What a Claude turn's events do, for both runners (ADR 0068): the CLI
// runner reads them from stream-json lines, the SDK runner from query().

import { chargeTask } from "../../core/app/tasks.ts";
import { type OpenTurn, TASK_PREFIX } from "../../core/app/turns.ts";
import { MetricsTracker, type TurnMetrics } from "../../core/domain/metrics.ts";
import type { TurnStep } from "../../core/domain/steps.ts";
import { taskIdOf } from "../../core/domain/task.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { SessionRepo, SessionTotals } from "../../ports/store/session.ts";
import type { Repositories, Transactional } from "../../ports/store/store.ts";
import { throttle } from "../headless/throttle.ts";
import { type ClaudeEvent, REFUSED } from "./stream.ts";

export type ClaudeResult = Extract<ClaudeEvent, { kind: "result" }>;

/** The "model" of messages Claude Code writes itself, such as API errors. */
const SYNTHETIC = "<synthetic>";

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
  /** The model of the agent's latest reply; a fallback can change it mid-turn (ADR 0178). */
  private mainModel: string | undefined;
  /** Why the model refused, for a result that ends in a refusal. */
  private refusal: string | undefined;
  private readonly live: ReturnType<typeof throttle>;
  // Rounds are counted per agent, and per subagent (keyed by parent).
  private readonly rounds = new Map<string, number>();
  private readonly lastMessage = new Map<string, string>();
  private readonly subagentTypes = new Map<string, string>();
  private readonly taskId: string | null;
  /** The session's totals before this turn, and after its latest result (ADR 0175). */
  private readonly before: SessionTotals | undefined;
  private latest: SessionTotals | undefined;
  /** The totals this turn's share was taken from; none when it counts from zero. */
  private base: SessionTotals | undefined;
  /** Committed or charged: nothing more is owed for this run. */
  private settled = false;

  constructor(
    private readonly turn: OpenTurn,
    private readonly deps: {
      store: Pick<
        SessionRepo,
        "getSession" | "saveSession" | "saveSessionTotals"
      > &
        Pick<Repositories, "tasks"> &
        Transactional;
      events?: EventPublisher;
    },
    private readonly promptHash: string,
    /** False for a run given no MCP servers (a toolless agent, ADR 0185). */
    private readonly needsAgentbus = true,
  ) {
    const { message } = turn;
    this.taskId = taskIdOf(message.thread);
    this.before = deps.store.getSession(turn.agent.id, message.thread)?.totals;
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
      if (this.needsAgentbus && event.agentbus !== "connected") {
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
    } else if (event.kind === "refused") {
      // A subagent's refusal comes here too; only the result says the turn ended in one.
      this.refusal = event.notice;
    } else {
      this.result =
        event.reason === REFUSED
          ? {
              ...event,
              errors: [this.refusal ?? "the model refused the request"],
            }
          : event;
      const { totals, base } = endMetrics(
        this.tracker,
        event,
        this.mainModel,
        this.before,
      );
      this.latest = totals;
      this.base = base;
    }
  }

  /** Of this turn's cost, what failed runs already charged to the task. */
  get chargedUsd(): number {
    return this.base?.chargedUsd ?? 0;
  }

  /**
   * After the turn is committed: its result's running totals become the
   * baseline of the next turn. A failed turn leaves the baseline, so its
   * spend counts in the next committed turn's metrics.
   */
  saveTotals(): void {
    this.settled = true;
    if (this.latest) {
      this.deps.store.saveSessionTotals(
        this.turn.agent.id,
        this.turn.message.thread,
        this.latest,
      );
    }
  }

  /**
   * For a run that did not commit: charges its task what a result said it
   * spent, and notes it beside the baseline, so the session's next run does not
   * charge it again (ADR 0190). Without a result the cost is unknown.
   */
  chargeFailed(): void {
    const spent = this.tracker.snapshot().costUsd;
    if (this.settled || !this.taskId || spent === undefined) return;
    const { store } = this.deps;
    const { agent, message } = this.turn;
    store.transaction(() => {
      if (spent <= this.chargedUsd) return;
      chargeTask(store, message.thread, spent - this.chargedUsd);
      if (this.latest) {
        const { sessionId } = this.latest;
        store.saveSessionTotals(agent.id, message.thread, {
          ...(this.base ?? {
            sessionId,
            costUsd: 0,
            input: 0,
            cached: 0,
            output: 0,
          }),
          chargedUsd: spent,
        });
      }
    });
    this.settled = true;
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
    if (
      !parent &&
      event.model &&
      event.model !== SYNTHETIC &&
      event.model !== this.mainModel
    ) {
      this.mainModel = event.model;
      tracker.served(event.model, knownWindows.get(event.model));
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
 * This turn's share of the result's totals over every model (subagents
 * included) and of its cost, its time, and the main model's context window,
 * remembered for next turns. Returns the result's running totals and the
 * earlier ones taken off them.
 *
 * Results carry the session's running totals, a resumed session's included
 * (ADR 0175), so the totals before the turn are taken off. They count as
 * zero when the session differs or any total fell (a /clear, a zeroed
 * crash result): then the result is all this turn's, never negative.
 */
function endMetrics(
  tracker: MetricsTracker,
  result: ClaudeResult,
  mainModel: string | undefined,
  before: SessionTotals | undefined,
): { totals: SessionTotals | undefined; base: SessionTotals | undefined } {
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
  const now = result.sessionId
    ? {
        sessionId: result.sessionId,
        ...(result.costUsd !== undefined && { costUsd: result.costUsd }),
        input: sum("input"),
        cached: sum("cached"),
        output: sum("output"),
      }
    : undefined;
  const base =
    now &&
    before?.sessionId === now.sessionId &&
    (before.costUsd ?? 0) <= (now.costUsd ?? 0) &&
    before.input <= now.input &&
    before.cached <= now.cached &&
    before.output <= now.output
      ? before
      : undefined;
  const share = (k: "input" | "cached" | "output") => sum(k) - (base?.[k] ?? 0);
  tracker.end({
    ...(models.length > 0 && {
      input: share("input"),
      cached: share("cached"),
      output: share("output"),
    }),
    ...(window > 0 && { contextWindow: window }),
    ...(result.costUsd !== undefined && {
      costUsd: result.costUsd - (base?.costUsd ?? 0),
    }),
    ...(result.durationMs !== undefined && { durationMs: result.durationMs }),
  });
  return { totals: now, base };
}
