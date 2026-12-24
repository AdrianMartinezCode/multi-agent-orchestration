// One-time repair of stored steps (slow-steps plan, piece 2). Old tool_call
// steps carry the gate's whole proof trace in `decision.detail`; the audit and
// gate_traces tables hold it (ADR 0153). Only `serve` runs this, through
// `SqliteStore.repairSteps`, from `start` in main/run.ts once it holds the
// database lock and before it recovers claims or listens: it strips the detail
// in batches, each its own transaction, then VACUUMs and truncates the WAL so
// the file shrinks.
//
// The state lives in the settings row `steps-repair`, not in user_version, so a
// CLI open that bumps the version cannot skip the repair:
//   absent          nothing stripped yet
//   "vacuum-pending" some rows were stripped, the VACUUM is not done
//   "done"          never runs again
import { statSync } from "node:fs";
import type Database from "better-sqlite3";

const FLAG = "steps-repair";
const DEFAULT_BATCH = 500;
const LOG_EVERY_BATCHES = 20;

export type RepairOptions = {
  log?: (line: string) => void;
  /** Rowid range per transaction. */
  batchSize?: number;
  /** For tests: replaces `VACUUM`. */
  vacuum?: (db: Database.Database) => void;
  /** For tests: called after each committed batch, with its number from 1. */
  afterBatch?: (batch: number) => void;
};

type State = undefined | "vacuum-pending" | "done";

function readState(db: Database.Database): State {
  const row = db
    .prepare("SELECT value_json FROM settings WHERE key = ?")
    .get(FLAG) as { value_json: string } | undefined;
  return row === undefined ? undefined : (JSON.parse(row.value_json) as State);
}

const SET_STATE = `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
                   ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json,
                                                  updated_at = excluded.updated_at`;

function writeState(db: Database.Database, state: "vacuum-pending" | "done") {
  db.prepare(SET_STATE).run(
    FLAG,
    JSON.stringify(state),
    new Date().toISOString(),
  );
}

/** The database file plus its WAL, in bytes. */
function diskBytes(db: Database.Database): number {
  return [db.name, `${db.name}-wal`].reduce((sum, file) => {
    try {
      return sum + statSync(file).size;
    } catch {
      return sum;
    }
  }, 0);
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Strips the proof traces from old steps, then reclaims the space. Never runs twice. */
export function repairSteps(
  db: Database.Database,
  opts: RepairOptions = {},
): void {
  if (db.memory) return;
  const log = opts.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const batchSize = opts.batchSize ?? DEFAULT_BATCH;
  const vacuum = opts.vacuum ?? ((d: Database.Database) => d.exec("VACUUM"));
  let state = readState(db);
  if (state === "done") return;

  const bounds = db
    .prepare("SELECT min(rowid) AS lo, max(rowid) AS hi FROM turn_steps")
    .get() as { lo: number | null; hi: number | null };
  if (bounds.lo === null || bounds.hi === null) {
    // A fresh database: nothing to strip, nothing to reclaim.
    writeState(db, "done");
    return;
  }

  const started = performance.now();
  const sizeBefore = diskBytes(db);
  const rows = (
    db.prepare("SELECT count(*) AS n FROM turn_steps").get() as { n: number }
  ).n;
  log(
    `steps repair: stripping decision.detail from tool_call steps, ${rows} steps, ${mb(sizeBefore)} on disk`,
  );

  const strip = db.prepare(
    `UPDATE turn_steps SET data_json = json_remove(data_json, '$.decision.detail')
     WHERE rowid >= ? AND rowid < ? AND kind = 'tool_call'
       AND json_type(data_json, '$.decision.detail') IS NOT NULL`,
  );
  let stripped = 0;
  let batch = 0;
  for (let lo = bounds.lo; lo <= bounds.hi; lo += batchSize) {
    // One transaction per batch: a stop keeps the batches before it. The first
    // batch that changes a row also marks the VACUUM pending, so a stop right
    // after the last batch still finishes with the VACUUM on the next open.
    db.transaction(() => {
      const changed = strip.run(lo, lo + batchSize).changes;
      stripped += changed;
      if (changed > 0 && state === undefined) {
        writeState(db, "vacuum-pending");
        state = "vacuum-pending";
      }
    })();
    batch++;
    if (batch % LOG_EVERY_BATCHES === 0) {
      log(`steps repair: batch ${batch}, ${stripped} steps stripped`);
    }
    opts.afterBatch?.(batch);
  }

  if (state === undefined) {
    log("steps repair: no step carries a detail, nothing to reclaim");
    writeState(db, "done");
    return;
  }
  log(`steps repair: ${stripped} steps stripped, running VACUUM`);
  try {
    vacuum(db);
    db.pragma("wal_checkpoint(TRUNCATE)");
  } catch (err) {
    log(`VACUUM postponed: ${(err as Error).message}`);
    return;
  }
  writeState(db, "done");
  log(
    `steps repair: done in ${((performance.now() - started) / 1000).toFixed(1)} s, ${mb(sizeBefore)} before, ${mb(diskBytes(db))} after`,
  );
}
