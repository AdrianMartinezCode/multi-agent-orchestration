// What agy's stream does to a turn: the session, the model calls, the metrics,
// and the ledger that holds every tool step against the hook's decisions
// (docs/plan/antigravity-cli/spec.md, fail-closed layer 4). agy can silently
// never load our hook, so a step without an allow decision stops the turn.
import type { OpenTurn } from "../../core/app/turns.ts";
import { MetricsTracker, type TurnMetrics } from "../../core/domain/metrics.ts";
import type { TurnStep } from "../../core/domain/steps.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { SessionRepo } from "../../ports/store/session.ts";
import { throttle } from "../headless/throttle.ts";
import { type RunFiles, runFilesUnchanged } from "./run-files.ts";
import type { AgyEvent } from "./stream.ts";

export type AgyResult = Extract<AgyEvent, { kind: "result" }>;
type ToolEvent = Extract<AgyEvent, { kind: "tool" }>;

/** One tool call as the stream shows it, from its first line to its `DONE`. */
type Step = { tool: string; key: string; done: boolean };

type Stop = (reason: string) => void;

export class AgyTurnStream {
  private readonly tracker = new MetricsTracker(Date.now);
  result: AgyResult | undefined;
  /** Why the turn must fail for good, with no retry. */
  violation: string | undefined;
  sawInit = false;
  private stop: Stop = () => {};
  private readonly steps: Step[] = [];
  /** The latest step of each `step_index`. */
  private readonly latest = new Map<number, Step>();
  private readonly timers = new Set<NodeJS.Timeout>();
  private readonly live: ReturnType<typeof throttle>;
  private round = 0;
  private textStep: number | undefined;
  private reply: Extract<TurnStep, { kind: "model_call" }> | undefined;

  constructor(
    private readonly turn: OpenTurn,
    private readonly deps: {
      store: Pick<SessionRepo, "saveSession">;
      events?: EventPublisher;
    },
    private readonly opts: {
      files: RunFiles;
      promptHash: string;
      model: string | undefined;
      /** How long an `ACTIVE` step may wait for the hook's decision. */
      toolWaitMs: number;
    },
  ) {
    this.live = throttle(
      () =>
        deps.events?.emit({
          type: "turn_metrics",
          agent: turn.agent.id,
          messageId: turn.message.id,
          metrics: this.tracker.snapshot(),
        }),
      1000,
    );
  }

  /** Memory and CPU of the `agy` process (ADR 0053). */
  sample(rssBytes: number, cpuSeconds: number): void {
    this.tracker.sample(rssBytes, cpuSeconds);
    this.live.call();
  }

  /** Handles one event; `stop` ends the run with a reason. */
  handle(event: AgyEvent, stop: Stop): void {
    this.stop = stop;
    if (event.kind === "init") {
      this.sawInit = true;
      this.deps.store.saveSession(
        this.turn.agent.id,
        this.turn.message.thread,
        {
          id: event.conversationId,
          promptHash: this.opts.promptHash,
        },
      );
      if (this.opts.model) this.tracker.served(this.opts.model);
    } else if (event.kind === "text") {
      this.text(event.text, event.stepIndex);
    } else if (event.kind === "tool") {
      this.toolStep(event);
    } else if (event.kind === "result") {
      this.result = event;
      const { input, output, cacheRead } = event.usage ?? {};
      this.tracker.end({
        ...(input !== undefined && { input }),
        ...(output !== undefined && { output }),
        ...(cacheRead !== undefined && { cached: cacheRead }),
      });
      this.checkAll();
    } else {
      // It may hide a tool step.
      this.violate(`unreadable agy output (${event.reason}): ${event.line}`);
    }
  }

  /** The process ended: the last check of every step and of the run files. */
  finish(): TurnMetrics {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.stop = () => {};
    this.checkAll();
    this.checkFiles();
    this.live.flush();
    return this.tracker.snapshot();
  }

  private toolStep({ tool, key, stepIndex, state }: ToolEvent): void {
    this.checkFiles();
    let step = this.latest.get(stepIndex);
    // Anything but a further line of an open step counts as one more call.
    if (!step || step.done || step.tool !== tool || step.key !== key) {
      step = { tool, key, done: false };
      this.steps.push(step);
      this.latest.set(stepIndex, step);
    }
    if (state === "DONE") {
      step.done = true;
      this.check(step, true);
    } else if (!this.check(step, false)) {
      const waiting = step;
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        this.check(waiting, true);
      }, this.opts.toolWaitMs);
      this.timers.add(timer);
    }
  }

  /**
   * Steps carry no call id, so calls of one tool and key are counted: there
   * must be an allow decision for each. False while the hook has yet to decide
   * and `final` does not ask for an answer now.
   */
  private check({ tool, key }: Step, final: boolean): boolean {
    const same = (c: { tool: string; key: string }) =>
      c.tool === tool && c.key === key;
    const calls = this.steps.filter(same).length;
    const decisions = this.turn.hookCalls.filter(same);
    const allowed = decisions.filter((c) => c.decision === "allow").length;
    if (calls <= allowed) return true;
    if (!final && decisions.length < calls) return false;
    this.violate(
      `agy ran ${tool}${key && ` (${key})`} without an allow decision of the gate`,
    );
    return true;
  }

  private checkAll(): void {
    for (const step of this.steps) this.check(step, true);
  }

  private checkFiles(): void {
    if (!runFilesUnchanged(this.opts.files)) {
      this.violate(`the run files in ${this.opts.files.dir} were changed`);
    }
  }

  private violate(reason: string): void {
    this.violation ??= reason;
    this.stop(this.violation);
  }

  /** Pieces of the reply; a new `step_index` is a new model call. */
  private text(text: string, stepIndex: number | undefined): void {
    if (!this.reply || stepIndex !== this.textStep) {
      this.textStep = stepIndex;
      this.reply = { kind: "model_call", round: ++this.round, text: "" };
      this.turn.steps.push(this.reply);
      this.deps.events?.emit({
        type: "model_call",
        agent: this.turn.agent.id,
        messageId: this.turn.message.id,
        round: this.round,
      });
    }
    this.reply.text = `${this.reply.text ?? ""}${text}`;
    this.live.call();
  }
}
