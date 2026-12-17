// Gate traces and the settings table (ADR 0149): the trace rows (stored
// gzipped, ADR 0153) with their retention, counted on the compressed size, and
// the one setting that says which decisions keep a trace.

import { gunzipSync, gzipSync } from "node:zlib";
import type Database from "better-sqlite3";
import {
  DEFAULT_TRACE_SETTINGS,
  parseTraceSettings,
  type TraceSettings,
} from "../../core/domain/gate-traces.ts";
import type {
  GateTraceSettings,
  GateTraces,
} from "../../ports/store/settings.ts";
import { now } from "./rows.ts";

export const DEFAULT_TRACE_MAX_BYTES = 200 * 1024 * 1024;
export const DEFAULT_TRACE_MAX_DAYS = 30;

const KEY = "gate-traces";
const DAY_MS = 24 * 60 * 60 * 1000;

export type TraceLimits = { traceMaxBytes?: number; traceMaxDays?: number };

export class SqliteGateTraceSettings implements GateTraceSettings {
  constructor(private readonly db: Database.Database) {}

  get(): TraceSettings {
    try {
      const row = this.db
        .prepare("SELECT value_json FROM settings WHERE key = ?")
        .get(KEY) as { value_json: string } | undefined;
      return row
        ? parseTraceSettings(JSON.parse(row.value_json))
        : DEFAULT_TRACE_SETTINGS;
    } catch (err) {
      // Evidence settings never stop a decision: fall back to the default.
      process.stderr.write(`gate: trace_error: settings: ${String(err)}\n`);
      return DEFAULT_TRACE_SETTINGS;
    }
  }

  put(settings: TraceSettings): void {
    const valid = parseTraceSettings(settings);
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run(KEY, JSON.stringify(valid), now());
  }
}

export class SqliteGateTraces implements GateTraces {
  private readonly maxBytes: number;
  private readonly maxDays: number;

  constructor(
    private readonly db: Database.Database,
    limits: TraceLimits = {},
  ) {
    this.maxBytes = limits.traceMaxBytes ?? DEFAULT_TRACE_MAX_BYTES;
    this.maxDays = limits.traceMaxDays ?? DEFAULT_TRACE_MAX_DAYS;
  }

  /** The trace JSON of row `id`, gunzipped; null when there is no such row. */
  read(id: number): string | null {
    const row = this.db
      .prepare("SELECT trace_gz FROM gate_traces WHERE id = ?")
      .get(id) as { trace_gz: Buffer } | undefined;
    return row ? gunzipSync(row.trace_gz).toString("utf8") : null;
  }

  /** The retention caps in force. */
  limits(): { maxBytes: number; maxDays: number } {
    return { maxBytes: this.maxBytes, maxDays: this.maxDays };
  }

  stats(): { traces: number; bytes: number } {
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS traces, COALESCE(SUM(size), 0) AS bytes FROM gate_traces",
      )
      .get() as { traces: number; bytes: number };
    return row;
  }

  /**
   * Stores `json` for the audit row `auditSeq` and points the row at it. Call
   * inside the audit's transaction. A failure is logged and leaves the audit
   * row without a trace; it never throws.
   */
  insert(auditSeq: number, json: string): void {
    try {
      const gz = gzipSync(json);
      const { lastInsertRowid } = this.db
        .prepare(
          "INSERT INTO gate_traces (audit_seq, created_at, size, trace_gz) VALUES (?, ?, ?, ?)",
        )
        .run(auditSeq, now(), gz.length, gz);
      this.db
        .prepare("UPDATE audit SET trace_id = ? WHERE seq = ?")
        .run(lastInsertRowid, auditSeq);
      this.prune();
    } catch (err) {
      process.stderr.write(`gate: trace_error: store: ${String(err)}\n`);
    }
  }

  /** Deletes traces older than the day cap, then the oldest past the byte cap. */
  private prune(): void {
    // Ids rise with time, so the oldest trace is the lowest id.
    const oldest = this.db
      .prepare("SELECT created_at FROM gate_traces ORDER BY id LIMIT 1")
      .get() as { created_at: string } | undefined;
    const cutoff = new Date(Date.now() - this.maxDays * DAY_MS).toISOString();
    if (oldest && oldest.created_at < cutoff) {
      this.dropWhere("created_at < ?", cutoff);
    }
    let { bytes } = this.stats();
    if (bytes <= this.maxBytes) return;
    let last = 0;
    // A cursor from the oldest: it stops as soon as the rest fits.
    const oldestFirst = this.db
      .prepare("SELECT id, size FROM gate_traces ORDER BY id")
      .iterate() as IterableIterator<{ id: number; size: number }>;
    for (const { id, size } of oldestFirst) {
      if (bytes <= this.maxBytes) break;
      bytes -= size;
      last = id;
    }
    this.dropWhere("id <= ?", last);
  }

  /** Deletes the traces matching `where` and clears the trace_id of their audit rows. */
  private dropWhere(where: string, arg: string | number): void {
    this.db
      .prepare(
        `UPDATE audit SET trace_id = NULL
         WHERE seq IN (SELECT audit_seq FROM gate_traces WHERE ${where})`,
      )
      .run(arg);
    this.db.prepare(`DELETE FROM gate_traces WHERE ${where}`).run(arg);
  }
}
