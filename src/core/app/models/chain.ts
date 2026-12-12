import type { Clock } from "../../../ports/clock.ts";
import type { ModelAdapter } from "../../../ports/model.ts";
import type { Strategy } from "../../domain/models/config.ts";
import { classify } from "../../domain/models/errors.ts";
import type { Health, Unavailable } from "../../domain/models/health.ts";
import type { Attempt, TurnEvent, TurnRequest } from "../../domain/types.ts";

// A fallback chain (ADR 0062): walk the candidates in order, skip the ones that
// cannot take the call, classify each failure, record every attempt.

/** A chain member and what the chain knows about it. */
export type Member = {
  adapter: ModelAdapter;
  /** False: cannot call tools. */
  tools?: boolean;
  context?: number;
};

/** Characters / 4 over messages and tool schemas: rough, but enough to skip small windows. */
export function estimateTokens(req: TurnRequest): number {
  let chars = JSON.stringify(req.tools).length;
  for (const m of req.messages) {
    chars += m.content.length;
    if (m.role !== "tool" && m.toolCalls)
      chars += JSON.stringify(m.toolCalls).length;
  }
  return Math.ceil(chars / 4);
}

/** Every candidate failed, or one failed in a way no other could fix. */
export class ChainError extends Error {
  constructor(
    readonly chain: string,
    readonly attempts: Attempt[],
    cause?: unknown,
  ) {
    const tried = attempts
      .map((a) => `${a.model}: ${a.outcome}${a.reason ? ` (${a.reason})` : ""}`)
      .join("; ");
    super(`chain ${chain}: no model answered [${tried}]`, { cause });
    this.name = "ChainError";
  }
}

type Done = Extract<TurnEvent, { type: "done" }>;

export class ChainModel implements ModelAdapter {
  private calls = 0;

  constructor(
    readonly id: string,
    private readonly members: Member[],
    private readonly health: Health,
    private readonly clock: Clock,
    private readonly strategy: Strategy = "priority",
  ) {}

  /** Members in the order this call tries them. */
  private ordered(): Member[] {
    const start =
      this.strategy === "round-robin" ? this.calls % this.members.length : 0;
    this.calls += 1;
    return [...this.members.slice(start), ...this.members.slice(0, start)];
  }

  /** Why a member is skipped for this request, if it is. */
  private skip(
    m: Member,
    req: TurnRequest,
    tokens: number,
  ): { reason: string; until?: number } | undefined {
    if (m.tools === false && req.tools.length > 0)
      return { reason: "no_tools" };
    if (m.context !== undefined && tokens > m.context)
      return { reason: "context" };
    const u: Unavailable | undefined = this.health.unavailable(m.adapter.id);
    return u && { reason: u.reason, until: u.until };
  }

  async *complete(req: TurnRequest): AsyncIterable<TurnEvent> {
    const tokens = estimateTokens(req);
    const attempts: Attempt[] = [];
    const skipped: { m: Member; until: number }[] = [];
    const ready: Member[] = [];
    for (const m of this.ordered()) {
      const s = this.skip(m, req, tokens);
      if (!s) {
        ready.push(m);
        continue;
      }
      attempts.push({
        model: m.adapter.id,
        outcome: "skipped",
        reason: s.reason,
      });
      // Cooling or over a limit may still answer; missing tools or context will not.
      if (s.until !== undefined) skipped.push({ m, until: s.until });
    }
    // Fail open: with nothing ready, try the skipped ones, soonest available first.
    const queue =
      ready.length > 0
        ? ready
        : skipped.sort((a, b) => a.until - b.until).map((s) => s.m);

    for (const m of queue) {
      const id = m.adapter.id;
      const started = this.clock.now();
      this.health.started(id);
      try {
        const events = await collectAll(m.adapter.complete(req));
        this.health.succeeded(id);
        attempts.push({
          model: id,
          outcome: "ok",
          ms: this.clock.now() - started,
        });
        const done =
          events.at(-1)?.type === "done" ? (events.pop() as Done) : undefined;
        yield* events;
        yield { ...done, type: "done", attempts };
        return;
      } catch (err) {
        const c = classify(err, this.clock.now());
        if (c.cls !== "aborted") this.health.failed(id, c);
        attempts.push({
          model: id,
          outcome: "failed",
          reason: c.cls,
          ms: this.clock.now() - started,
          ...(c.status && { status: c.status }),
          error: c.message,
        });
        if (c.action === "stop") {
          if (c.cls === "aborted") throw err;
          throw new ChainError(this.id, attempts, err);
        }
      }
    }
    throw new ChainError(this.id, attempts);
  }

  cost(): number {
    return 0; // each member reports its own cost in `done`
  }
}

/** Buffers a call: a candidate that fails halfway must not have yielded anything. */
async function collectAll(
  events: AsyncIterable<TurnEvent>,
): Promise<TurnEvent[]> {
  const out: TurnEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
}
