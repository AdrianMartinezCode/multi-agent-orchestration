import type Database from "better-sqlite3";

/** Tables the database tab may read (ADR 0046). Nothing else, and no writes. */
export const DB_TABLES = [
  "messages",
  "turns",
  "turn_steps",
  "audit",
  "sessions",
  "approvals",
  "schedules",
  "tasks",
  "task_events",
  "plans",
  "plan_revisions",
  "plan_steps",
  "feedback",
] as const;

export type DbTable = (typeof DB_TABLES)[number];

export type TablePage = {
  table: DbTable;
  /** Newest first; each row has `_rowid`. */
  rows: Record<string, unknown>[];
  /** Pass as `before` for the next, older page; null at the end. */
  next: number | null;
};

export const isDbTable = (name: string): name is DbTable =>
  (DB_TABLES as readonly string[]).includes(name);

/** `*_json` columns come back parsed, so the page shows structure, not escaped strings. */
function parseJson(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (key.endsWith("_json") && typeof value === "string") {
      try {
        out[key] = JSON.parse(value);
        continue;
      } catch {
        // keep the text
      }
    }
    out[key] = value;
  }
  return out;
}

export function tableCounts(
  db: Database.Database,
): { name: DbTable; rows: number }[] {
  return DB_TABLES.map((name) => ({
    name,
    rows: (
      db.prepare(`SELECT count(*) AS n FROM ${name}`).get() as { n: number }
    ).n,
  }));
}

/** One page of a table, newest first by rowid. `table` must be from the allow-list. */
export function readTable(
  db: Database.Database,
  table: DbTable,
  opts: { before: number | null; limit: number },
): TablePage {
  if (!isDbTable(table)) throw new Error(`no table '${String(table)}'`);
  const rows = db
    .prepare(
      `SELECT rowid AS _rowid, * FROM ${table}
       WHERE @before IS NULL OR rowid < @before
       ORDER BY rowid DESC LIMIT @limit`,
    )
    .all(opts) as Record<string, unknown>[];
  const last = rows.at(-1)?._rowid;
  return {
    table,
    rows: rows.map(parseJson),
    next: rows.length === opts.limit && typeof last === "number" ? last : null,
  };
}
