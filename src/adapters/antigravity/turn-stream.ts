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
import type { AgyEvent, AgyUsage } from "./stream.ts";

export type AgyResult = Extract<AgyEvent, { kind: "result" }>;
type ToolEvent = Extract<AgyEvent, { kind: "tool" }>;

/** One tool call as the stream shows it: `ACTIVE` until `DONE` or `ERROR`. */
type Step = { tool: string; key: string; state: ToolEvent["state"] };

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
      if (event.usage) this.usage(event.usage, event.stepIndex);
      if (event.text) this.text(event.text, event.stepIndex);
    } else if (event.kind === "tool") {
      this.toolStep(event);
    } else if (event.kind === "result") {
      // Its usage adds up the whole conversation, so the turn's counts come
      // from the steps instead.
      this.result = event;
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
    if (step?.state !== "ACTIVE" || step.tool !== tool || step.key !== key) {
      step = { tool, key, state };
      this.steps.push(step);
      this.latest.set(stepIndex, step);
    }
    step.state = state;
    if (state !== "ACTIVE") {
      this.check(step, this.steps);
    } else if (!this.covered(step)) {
      // The hook has yet to decide, or it denied and `ERROR` is still to come.
      const waiting = step;
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        if (waiting.state !== "ACTIVE") return;
        // Later steps have their own time to wait.
        const until = this.steps.indexOf(waiting) + 1;
        this.check(waiting, this.steps.slice(0, until), true);
      }, this.opts.toolWaitMs);
      this.timers.add(timer);
    }
  }

  // Steps carry no call id, so the calls of one tool and key are counted.
  private decisions({ tool, key }: Step) {
    const calls = this.turn.hookCalls.filter(
      (c) => c.tool === tool && c.key === key,
    );
    const allowed = calls.filter((c) => c.decision === "allow").length;
    return { decided: calls.length, allowed };
  }

  /**
   * Whether there is a decision for every step of the key, and an allow one for
   * every call that may have run.
   */
  private covered(step: Step): boolean {
    const same = this.steps.filter(
      (s) => s.tool === step.tool && s.key === step.key,
    );
    const mayRun = same.filter((s) => s.state !== "ERROR");
    const { decided, allowed } = this.decisions(step);
    return same.length <= decided && mayRun.length <= allowed;
  }

  /**
   * Every ended step needs a decision of the hook, and every `DONE` one an allow
   * decision. With `overdue`, an `ACTIVE` step needs a decision too and counts
   * as one that ran.
   */
  private check(step: Step, steps: Step[], overdue = false): void {
    const { tool, key } = step;
    const same = steps.filter((s) => s.tool === tool && s.key === key);
    const ended = same.filter((s) => overdue || s.state !== "ACTIVE").length;
    const ran = same.filter(
      (s) => s.state === "DONE" || (overdue && s.state === "ACTIVE"),
    ).length;
    const { decided, allowed } = this.decisions(step);
    if (ended <= decided && ran <= allowed) return;
    this.violate(
      `agy ran ${tool}${key && ` (${key})`} without an allow decision of the gate`,
    );
  }

  private checkAll(): void {
    for (const step of this.steps) this.check(step, this.steps, true);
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

  /**
   * One model call's usage, once per step. `input` excludes cache reads. A call
   * without both main counts is left out.
   */
  private usage(
    { input, output, cacheRead }: AgyUsage,
    stepIndex: number | undefined,
  ): void {
    if (input === undefined || output === undefined) return;
    this.tracker.reply(
      String(stepIndex),
      { input, output, cacheRead: cacheRead ?? 0, cacheWrite: 0 },
      true,
    );
    this.live.call();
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
