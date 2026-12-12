import type { Limits } from "../../../models/config.ts";
import type { Classified, ErrorClass } from "./errors.ts";

// Per-model health in memory, shared by every chain in the process (ADR 0062):
// cooldowns after failures and request counts for `rpm` / `rpd`.

export const BACKOFF_BASE_MS = 30_000;
export const BACKOFF_MAX_MS = 10 * 60_000;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export type ModelHealth = {
  /** Epoch ms; absent or past means available. */
  coolUntil?: number;
  failures: number;
  lastReason?: ErrorClass;
  lastError?: string;
  /** Start times of recent calls, for `rpm` / `rpd`; older than a day are dropped. */
  calls: number[];
};

export type HealthView = Omit<ModelHealth, "calls"> & { callsToday: number };

/** Why a model cannot take a call now, and until when. */
export type Unavailable = { reason: "cooling" | "limit"; until: number };

export class Health {
  private readonly state = new Map<string, ModelHealth>();

  constructor(
    private readonly limits: (model: string) => Limits | undefined = () =>
      undefined,
    private readonly now: () => number = Date.now,
  ) {}

  private get(model: string): ModelHealth {
    let h = this.state.get(model);
    if (!h) {
      h = { failures: 0, calls: [] };
      this.state.set(model, h);
    }
    return h;
  }

  /** Undefined when the model can take a call now. */
  unavailable(model: string): Unavailable | undefined {
    const h = this.state.get(model);
    if (!h) return undefined;
    const now = this.now();
    if (h.coolUntil !== undefined && h.coolUntil > now) {
      return { reason: "cooling", until: h.coolUntil };
    }
    h.calls = h.calls.filter((t) => t > now - DAY);
    const limits = this.limits(model);
    if (limits?.rpm !== undefined) {
      const recent = h.calls.filter((t) => t > now - MINUTE);
      if (recent.length >= limits.rpm) {
        return { reason: "limit", until: (recent[0] as number) + MINUTE };
      }
    }
    if (limits?.rpd !== undefined && h.calls.length >= limits.rpd) {
      return { reason: "limit", until: (h.calls[0] as number) + DAY };
    }
    return undefined;
  }

  /** A call is starting: counts toward `rpm` / `rpd` whatever its outcome. */
  started(model: string): void {
    this.get(model).calls.push(this.now());
  }

  succeeded(model: string): void {
    const h = this.get(model);
    h.failures = 0;
    delete h.coolUntil;
    delete h.lastReason;
    delete h.lastError;
  }

  /** Records a failure and sets the cooldown the classification asks for. */
  failed(model: string, c: Classified): void {
    const h = this.get(model);
    h.failures += 1;
    h.lastReason = c.cls;
    h.lastError = c.message;
    if (c.cooldown === null) return;
    const ms =
      c.cooldown === "backoff"
        ? Math.min(BACKOFF_BASE_MS * 2 ** (h.failures - 1), BACKOFF_MAX_MS)
        : c.cooldown;
    h.coolUntil = this.now() + ms;
  }

  /** A copy of every model's state, for the API; a past cooldown is left out. */
  snapshot(): Record<string, HealthView> {
    const now = this.now();
    const out: Record<string, HealthView> = {};
    for (const [model, h] of this.state) {
      const { calls, coolUntil, ...rest } = h;
      out[model] = {
        ...rest,
        ...(coolUntil !== undefined && coolUntil > now && { coolUntil }),
        callsToday: calls.filter((t) => t > now - DAY).length,
      };
    }
    return out;
  }
}
