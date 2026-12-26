import type { Clock } from "../../ports/clock.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { Gate } from "../../ports/gate.ts";
import type {
  AgentRunner,
  TurnOutcome,
  TurnResult,
} from "../../ports/runner.ts";
import type { AuditLog } from "../../ports/store/audit.ts";
import type { MessageQueue } from "../../ports/store/queue.ts";
import type { ThreadQueries } from "../../ports/store/thread.ts";
import type { Agent, LoadedAgent } from "../domain/agent.ts";
import { turnInfo } from "../domain/agent-code.ts";
import { auditDetail, describeDecision } from "../domain/gate.ts";
import type { AgentId, Envelope, RunnerName } from "../domain/types.ts";
import { CANCELLED, type CancelRegistry } from "./cancel.ts";
import { releaseOrCancelled } from "./runners/release.ts";
import { overBudget } from "./task-guards.ts";
import {
  settleAfterFailure,
  type TaskOpsStore,
  taskRunStarted,
} from "./tasks.ts";
import { threadContext } from "./thread-context.ts";
import { isBusy, logBusy, whenFree } from "./when-free.ts";

export type DispatcherDeps = {
  store: TaskOpsStore &
    Pick<
      MessageQueue,
      "activeBefore" | "claimNext" | "exhausted" | "get" | "release" | "unclaim"
    > &
    AuditLog &
    Pick<ThreadQueries, "threadTurns" | "threadTainted">;
  /** Looked up on every claim, so an agent folder added while running is found. */
  agents: (id: AgentId) => Agent | undefined;
  /** Agents with `kind: instantiated`, read on every claim (ADR 0049). Default: none. */
  instantiated?: () => AgentId[];
  /** Agent → `max_concurrent_tasks`, read on every claim (ADR 0067). Default: none. */
  taskLimits?: () => Record<AgentId, number>;
  /** A runner per runner kind, picked by `spec.runner` on every turn (ADR 0081). */
  runners: Partial<Record<RunnerName, AgentRunner>>;
  /** Checks each turn before it runs (`turn_limit/1`, ADR 0035). */
  gate: Gate;
  /** Paces the queue poll in `runUntilIdle`. */
  clock: Clock;
  events?: EventPublisher;
  onTurn?: (outcome: TurnOutcome) => void;
  /** Running turns the human can cancel (ADR 0058). */
  cancels?: CancelRegistry;
};

/** The gate's fail-closed rule (ADR 0031): the rules did not load or answer. */
const RULES_ERROR = "rules_error/0";

/** Later than any message: `activeBefore` it is everything queued or claimed. */
const EVER = "9999-12-31T23:59:59.999Z";

const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : String(e);

/**
 * Claims queued messages one at a time and hands each to the runner for its
 * agent's runner kind (ADR 0020, 0081).
 */
export class Dispatcher {
  /** Writes about claimed messages that wait for the database to be free. */
  private waiting = 0;
  /**
   * Agents whose last gate answer was that the rules do not load. One leaves on
   * its next good answer. `holding` also drops one that no longer exists, or has
   * no message queued or claimed: no gate answer would come for it.
   */
  private readonly rulesBroken = new Set<AgentId>();
  /**
   * The agents of `rulesBroken` that the claim leaves out: asked again by the
   * next pass, and every `pollMs` while a turn runs.
   */
  private readonly skipped = new Set<AgentId>();
  /** Turns a runner has now. */
  private delivering = 0;
  /** The `hold` of the latest `runUntilIdle`. */
  private hold: (() => boolean) | undefined;

  constructor(private readonly deps: DispatcherDeps) {}

  /**
   * Whether messages stay queued on purpose: some agent's rules do not load, or
   * a restart waits for the running turns. The watchdog does not count that wait.
   */
  get holding(): boolean {
    return this.heldForRules() || (this.hold?.() ?? false);
  }

  private heldForRules(): boolean {
    if (this.rulesBroken.size === 0) return false;
    const waiting = new Set(
      this.deps.store.activeBefore(EVER).map((m) => m.to),
    );
    for (const id of this.rulesBroken) {
      if (!waiting.has(id) || !this.deps.agents(id)) {
        this.rulesBroken.delete(id);
      }
    }
    return this.rulesBroken.size > 0;
  }

  /** A write about a claimed message: it must happen, or the claim stays (ADR 0187). */
  private async write<T>(what: string, fn: () => T): Promise<T> {
    this.waiting++;
    try {
      return await whenFree(this.deps.clock, what, fn);
    } finally {
      this.waiting--;
    }
  }

  /**
   * Claims the next queued message and runs its turn. "idle" when nothing is
   * queued; "paused" when the rules do not load, with the message left queued.
   */
  async runOnce(): Promise<"worked" | "idle" | "paused"> {
    this.skipped.clear();
    const message = this.claim();
    if (!message) return "idle";
    const outcome = await this.dispatch(message);
    if (outcome === "paused") return "paused";
    this.deps.onTurn?.(outcome);
    return "worked";
  }

  /**
   * Runs turns until nothing is claimable and none is running. An agent whose
   * rules do not load keeps its messages queued while the others run; it is
   * asked again, at most once per `pollMs`, while a turn runs or after one
   * ended, and a pass that still holds it ends "paused". Up to `parallel`
   * turns run at once (ADR 0050), never two of one instance (the claim skips
   * busy ones, ADR 0049). A freed slot is refilled at once; while slots are
   * free, the queue is polled every `pollMs` for messages that arrive during
   * long turns, and `onTick` runs (schedules).
   * With `parallel: 1` turns run one after another. The gate's turn limit ends loops;
   * `maxTurns` (turns started) is only a guard for tests.
   */
  async runUntilIdle(
    opts: {
      maxTurns?: number;
      parallel?: number;
      pollMs?: number;
      onTick?: () => void;
      /** While true, no new turn starts; running ones finish (a restart, ADR 0091). */
      hold?: () => boolean;
    } = {},
  ): Promise<{
    turns: number;
    stopped: "idle" | "paused" | "max_turns" | "held";
  }> {
    this.hold = opts.hold;
    const parallel = Math.max(1, opts.parallel ?? 1);
    const pollMs = opts.pollMs ?? 1000;
    const running = new Set<Promise<void>>();
    let started = 0;
    let turns = 0;
    let retryAt = this.deps.clock.now() + pollMs;
    let turnsAtRetry = 0;
    this.skipped.clear();
    const room = () =>
      !opts.hold?.() &&
      // A turn whose end is not written yet: its message may look claimable.
      this.waiting === 0 &&
      running.size < parallel &&
      (opts.maxTurns === undefined || started < opts.maxTurns);

    for (;;) {
      let locked = false;
      try {
        opts.onTick?.();
        // Only beside a running turn, or after one ended (with `parallel: 1`
        // none runs here): alone, a held agent would spin the pass.
        if (
          (this.delivering > 0 || turns > turnsAtRetry) &&
          this.deps.clock.now() >= retryAt
        ) {
          this.skipped.clear();
          turnsAtRetry = turns;
          retryAt = this.deps.clock.now() + pollMs;
        }
        while (room()) {
          const message = this.claim();
          if (!message) break;
          started++;
          const run: Promise<void> = this.dispatch(message)
            .then((outcome) => {
              if (outcome === "paused") {
                started--;
                return;
              }
              turns++;
              this.deps.onTurn?.(outcome);
            })
            .finally(() => running.delete(run));
          running.add(run);
        }
      } catch (err) {
        // Nothing was claimed or fired: the next poll tries again (ADR 0187).
        if (!isBusy(err)) throw err;
        logBusy("queue poll", err);
        locked = true;
      }
      if (running.size === 0 && (!locked || opts.hold?.())) {
        const stopped = this.skipped.size
          ? "paused"
          : opts.hold?.()
            ? "held"
            : room()
              ? "idle"
              : "max_turns";
        return { turns, stopped };
      }
      // A waiting write holds `room()` shut: poll, so free slots fill after it.
      const poll = locked || this.waiting > 0 || room();
      await Promise.race(
        poll ? [...running, this.deps.clock.sleep(pollMs)] : running,
      );
    }
  }

  /** The oldest queued message whose instance is free (ADR 0049). */
  private claim(): Envelope | null {
    // A server stop cut off their last attempt, so no turn's end settled their
    // tasks; `claimNext` fails the ones outside a task.
    for (const m of this.deps.store.exhausted()) {
      const error = m.lastError ?? "max attempts reached";
      settleAfterFailure(
        this.deps.store,
        m,
        "released",
        error,
        this.deps.events,
      );
    }
    return this.deps.store.claimNext(null, {
      instantiated: this.deps.instantiated?.() ?? [],
      taskLimits: this.deps.taskLimits?.() ?? {},
      except: [...this.skipped],
    });
  }

  private async dispatch(message: Envelope): Promise<TurnOutcome | "paused"> {
    const { store, agents, runners, events, gate } = this.deps;
    const agent = agents(message.to);
    if (!agent) {
      const error = `unknown agent '${message.to}'`;
      await this.write("fail message", () => store.fail(message.id, error));
      return this.finished(message, { status: "failed", error });
    }

    let spec: ReturnType<Agent["load"]>;
    try {
      spec = agent.load();
    } catch (err) {
      // A broken agent.md may be fixed before the next attempt.
      events?.emit({ type: "turn_started", agent: agent.id, message });
      const error = errorMessage(err);
      // Cancelled, not released, when the human cancelled it during the wait.
      // In one transaction: a CLI cancel cannot come between the check and it.
      const result = await this.write("release message", () =>
        store.transaction(() => releaseOrCancelled(store, message, error)),
      );
      return this.finished(message, result);
    }

    const check = await gate({
      agent: spec.id,
      action: { kind: "turn" },
      spec,
      thread: threadContext(store, message),
      // A task that spent its budget runs no more turns (ADR 0067).
      ...(overBudget(store, message.thread) && {
        task: { overBudget: true },
      }),
      ...(message.team && { team: message.team }),
    });
    if (check.rule === RULES_ERROR) {
      this.rulesBroken.add(message.to);
      this.skipped.add(message.to);
      // Not the message's fault: keep it queued, attempts unchanged.
      await this.write("unclaim message", () =>
        store.transaction(() => {
          // A message cancelled meanwhile stays as the cancel left it.
          if (store.get(message.id)?.status === "claimed") {
            store.unclaim(message.id);
          }
        }),
      );
      return "paused";
    }
    this.rulesBroken.delete(message.to);
    // As "start run" found it: the human may cancel it while that write waits.
    const current =
      check.decision === "allow"
        ? await this.write("start run", () =>
            store.transaction(() => {
              const stored = store.get(message.id);
              if (stored?.status === "claimed") taskRunStarted(store, message);
              return stored;
            }),
          )
        : null;
    events?.emit({ type: "turn_started", agent: agent.id, message });
    if (check.decision !== "allow") {
      const error = describeDecision(check);
      await this.write("deny turn", () =>
        store.transaction(() => {
          store.audit({
            agent: spec.id,
            action: "turn",
            args: {},
            decision: check.decision,
            rule: check.rule,
            messageId: message.id,
            ...auditDetail(check),
          });
          store.fail(message.id, error);
        }),
      );
      return this.finished(message, { status: "failed", error });
    }
    if (current && current.status !== "claimed") {
      const error = current.lastError ?? CANCELLED;
      return this.finished(message, { status: "cancelled", error });
    }

    const runner = runners[spec.runner];
    if (!runner) {
      const error = `no runner '${spec.runner}'`;
      await this.write("fail message", () => store.fail(message.id, error));
      return this.finished(message, { status: "failed", error });
    }
    const signal = this.deps.cancels?.start(message.id);
    this.delivering++;
    try {
      const result = await runner.deliver(message, agent, signal);
      await afterTurn(agent, message, result);
      return await this.finished(message, result);
    } finally {
      this.delivering--;
      this.deps.cancels?.done(message.id, signal);
    }
  }

  private async finished(
    message: Envelope,
    result: TurnResult,
  ): Promise<TurnOutcome> {
    const { status, output, error } = result;
    // Only a released turn can have timed out (ADR 0116).
    const timedOut = status === "released" && result.timedOut === true;
    if (status !== "done") {
      await this.write("settle task", () =>
        settleAfterFailure(
          this.deps.store,
          message,
          status,
          error ?? status,
          this.deps.events,
          timedOut,
        ),
      );
    }
    this.deps.events?.emit({
      type: "turn_finished",
      agent: message.to,
      messageId: message.id,
      status,
      ...(output !== undefined && { output }),
      ...(error !== undefined && { error }),
    });
    return {
      message,
      status,
      ...(error !== undefined && { error }),
      ...(timedOut && { timedOut: true as const }),
    };
  }
}

/**
 * The agent's `afterTurn` hook (ADR 0084): it observes the result and cannot
 * change it. A throw is printed and ignored; without a loadable agent.ts it
 * does not run (the turn already reported why).
 */
async function afterTurn(
  agent: Agent,
  message: Envelope,
  result: TurnResult,
): Promise<void> {
  let loaded: LoadedAgent;
  try {
    loaded = await agent.loadWithCode();
  } catch {
    return;
  }
  const hook = loaded.code.afterTurn;
  if (!hook) return;
  const { status, output, error } = result;
  try {
    await hook(
      {
        status,
        ...(output !== undefined && { output }),
        ...(error !== undefined && { error }),
      },
      turnInfo(loaded.spec, message),
    );
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    process.stderr.write(`afterTurn: agents/${agent.id}: ${why}\n`);
  }
}
