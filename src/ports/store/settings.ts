import type { TraceSettings } from "../../core/domain/gate-traces.ts";

/** The setting that says which decisions keep a trace (ADR 0153). */
export interface GateTraceSettings {
  /** The stored setting, or the default when none (or an unreadable one) is stored. */
  get(): TraceSettings;
  /** Throws on an invalid setting and keeps the old one. */
  put(settings: TraceSettings): void;
}

/** The stored traces (ADR 0153); each is the JSON of one decision's proof tree. */
export interface GateTraces {
  /** The trace JSON, or null when it was never kept or was pruned. */
  read(id: number): string | null;
  /** How many traces are kept and their stored (compressed) bytes, the unit of the retention cap. */
  stats(): { traces: number; bytes: number };
  /** The retention caps: compressed bytes and days. */
  limits(): { maxBytes: number; maxDays: number };
}
