// Storage strategies for the agents database, measured (docs/research/storage/README.md).
//   pnpm tsx scripts/storage-bench.ts build [A,B,C,D,F]       make the variant files from the read-only copy
//   pnpm tsx scripts/storage-bench.ts pg-load [B|A]            load Postgres (database bench_b or bench_a)
//   pnpm tsx scripts/storage-bench.ts run --workloads w1,w2 --rounds 25 [--variants A,B,...]
//   pnpm tsx scripts/storage-bench.ts growth                   B's bytes per day, projected per month
//   pnpm tsx scripts/storage-bench.ts report                   markdown tables from results.jsonl
// Every database file lives in --dir (default /home/amart/agentbus-bench), never in the repo.
// The source file is only read. Nothing in src/, web/ or the live database changes.
// Variants: A today, B A without $.decision.detail (VACUUMed), C B split into one file per
// table (the 10 biggest attached), D B with a history file read through UNION ALL views,
// E (EB, EA) Postgres with the data of B (A), F A with a bigger cache_size and mmap_size.
// The SQLite workloads call the server's own query functions; Postgres runs translations.

import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import Database from "better-sqlite3";
import { agentActivity } from "../src/adapters/sqlite/queries/agent-details.ts";
import { readFacts } from "../src/adapters/sqlite/queries/metrics-facts.ts";
import { type MessageRow, toStored } from "../src/adapters/sqlite/rows.ts";
import { SqliteSteps } from "../src/adapters/sqlite/steps.ts";
import { SCORECARD_FACTS_SQL } from "../src/features/evals/adapters/sqlite.ts";

type Db = Database.Database;
type Row = Record<string, unknown>;
type Tally = { rows: number; bytes: number };

const DEFAULT_DIR = "/home/amart/agentbus-bench";
const SOURCE = "agents-2026-12-24.db";
const DAY_MS = 24 * 60 * 60 * 1000;
const HISTORY_TABLES = [
  "turn_steps",
  "turns",
  "audit",
  "task_events",
  "messages",
];
const ENDED = "('completed', 'failed', 'canceled')";
const PG = {
  host: "127.0.0.1",
  port: 55432,
  user: "postgres",
  password: "bench",
};

type Opts = {
  dir: string;
  variants: string[];
  workloads: string[];
  rounds: number;
};

// ---------- small helpers ----------

export const percentile = (values: number[], p: number): number => {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] as number;
};

const log = (...a: unknown[]) => process.stdout.write(`${a.join(" ")}\n`);
const mb = (n: number) => (n / 1e6).toFixed(1);
const q = (s: string) => `"${s}"`;
const one = <T = Row>(db: Db, sql: string, ...p: unknown[]): T =>
  db.prepare(sql).get(...p) as T;
const all = <T = Row>(db: Db, sql: string, ...p: unknown[]): T[] =>
  db.prepare(sql).all(...p) as T[];

const fileSize = (path: string): number =>
  existsSync(path) ? statSync(path).size : 0;

const readJson = <T>(path: string, fallback: T): T =>
  existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : fallback;

function merge(dir: string, file: string, patch: Row): void {
  const path = join(dir, file);
  writeFileSync(
    path,
    JSON.stringify({ ...readJson<Row>(path, {}), ...patch }, null, 1),
  );
}

// ---------- building the variants ----------

type TableStat = { table: string; rows: number; bytes: number; index: number };

/** Rows, table bytes and index bytes per table, from dbstat (pages incl. overflow). */
function tableStats(db: Db, schema = "main"): TableStat[] {
  const pages = new Map<string, number>(
    all<{ name: string; b: number }>(
      db,
      `SELECT name, sum(pgsize) AS b FROM dbstat('${schema}') GROUP BY name`,
    ).map((r) => [r.name, r.b]),
  );
  const objs = all<{ type: string; name: string; tbl_name: string }>(
    db,
    `SELECT type, name, tbl_name FROM ${schema}.sqlite_master WHERE name NOT LIKE 'sqlite_%'`,
  );
  return objs
    .filter((o) => o.type === "table")
    .map((t) => ({
      table: t.name,
      rows: one<{ n: number }>(
        db,
        `SELECT count(*) AS n FROM ${schema}.${q(t.name)}`,
      ).n,
      bytes: pages.get(t.name) ?? 0,
      index: objs
        .filter((o) => o.type === "index" && o.tbl_name === t.name)
        .reduce((s, o) => s + (pages.get(o.name) ?? 0), 0),
    }));
}

function openPlain(path: string): Db {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = FULL");
  db.pragma("busy_timeout = 5000");
  return db;
}

function checkpoint(path: string): void {
  const db = openPlain(path);
  db.pragma("wal_checkpoint(TRUNCATE)");
  db.close();
}

function copyOf(src: string, dst: string): void {
  if (!existsSync(dst)) {
    const t = performance.now();
    copyFileSync(src, dst);
    log(`copied ${dst} in ${((performance.now() - t) / 1000).toFixed(0)} s`);
  }
  // The source is read-only and the copy keeps its mode, and so does a -shm
  // SQLite made beside it while it was; an empty -wal means nothing is lost.
  chmodSync(dst, 0o644);
  if (fileSize(`${dst}-wal`) === 0) {
    rmSync(`${dst}-wal`, { force: true });
    rmSync(`${dst}-shm`, { force: true });
  }
}

/** The DDL (tables and their explicit indexes) of `tables`, and each table's columns. */
function ddlOf(db: Db, tables: string[]): { ddl: string[]; copy: string[] } {
  const ddl: string[] = [];
  const copy: string[] = [];
  for (const t of tables) {
    const m = all<{ sql: string }>(
      db,
      "SELECT sql FROM sqlite_master WHERE tbl_name = ? AND sql IS NOT NULL ORDER BY type DESC, rowid",
      t,
    );
    ddl.push(...m.map((x) => x.sql));
    const cols = all<{ name: string; type: string; pk: number }>(
      db,
      `PRAGMA table_info(${q(t)})`,
    );
    const intPk =
      cols.filter((c) => c.pk > 0).length === 1 &&
      cols.find((c) => c.pk > 0)?.type.toUpperCase() === "INTEGER";
    const names = cols.map((c) => q(c.name)).join(", ");
    copy.push(
      intPk
        ? `INSERT INTO ${q(t)} (${names}) SELECT ${names} FROM src.${q(t)} ORDER BY rowid`
        : `INSERT INTO ${q(t)} (rowid, ${names}) SELECT rowid, ${names} FROM src.${q(t)} ORDER BY rowid`,
    );
  }
  return { ddl, copy };
}

function build(o: Opts): void {
  mkdirSync(o.dir, { recursive: true });
  const src = join(o.dir, SOURCE);
  const free = statfsSync(o.dir);
  log(`free disk ${((free.bavail * free.bsize) / 1e9).toFixed(0)} GB`);
  const A = join(o.dir, "A.db");
  const F = join(o.dir, "F.db");
  const B = join(o.dir, "B.db");
  const sized = (v: string, path: string) => {
    const db = openPlain(path);
    const s = { size: fileSize(path), tables: tableStats(db) };
    db.close();
    merge(o.dir, "build.json", { [v]: s });
  };
  // One stage per call: each can take minutes on a loaded machine, and they resume.
  const stages: [string, string, () => void][] = [
    [
      "A.copy",
      "A",
      () => {
        copyOf(src, A);
        checkpoint(A);
      },
    ],
    [
      "F.copy",
      "F",
      () => {
        copyOf(src, F);
        checkpoint(F);
      },
    ],
    ["B.build", "B", () => buildB(A, B)],
    [
      "B.vacuum",
      "B",
      () => {
        const db = openPlain(B);
        db.exec("VACUUM");
        db.close();
        checkpoint(B);
      },
    ],
    ["B.stats", "B", () => sized("B", B)],
    ["C", "C", () => merge(o.dir, "build.json", { C: buildC(o.dir, B) })],
    ["D", "D", () => merge(o.dir, "build.json", { D: buildD(o.dir, B) })],
    ["A.stats", "A", () => sized("A", A)],
    [
      "F.stats",
      "F",
      () => merge(o.dir, "build.json", { F: { size: fileSize(F) } }),
    ],
  ];
  const done = readJson<Record<string, number>>(join(o.dir, "stages.json"), {});
  for (const [name, variant, fn] of stages) {
    if (!o.variants.includes(variant) || done[name]) continue;
    const t = performance.now();
    fn();
    done[name] = Math.round(performance.now() - t);
    writeFileSync(join(o.dir, "stages.json"), JSON.stringify(done, null, 1));
    log(
      `stage ${name} done in ${done[name]} ms; stages ${JSON.stringify(done)}`,
    );
    return;
  }
  log(`nothing left for ${o.variants.join(",")}: ${JSON.stringify(done)}`);
}

/** B: A without $.decision.detail, written as a fresh file (so already compact), then VACUUMed. */
function buildB(A: string, B: string): void {
  const tmp = `${B}.tmp`;
  rmSync(tmp, { force: true });
  const adb = new Database(A, { readonly: true });
  const tables = all<{ name: string }>(
    adb,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  ).map((t) => t.name);
  const { ddl, copy } = ddlOf(adb, tables);
  const userVersion = adb.pragma("user_version", { simple: true });
  adb.close();
  const db = new Database(tmp);
  db.pragma("journal_mode = OFF");
  db.pragma("synchronous = OFF");
  db.exec(`ATTACH '${A}' AS src`);
  for (const s of ddl.filter((x) => /CREATE TABLE/i.test(x))) db.exec(s);
  db.exec("BEGIN");
  for (const [i, t] of tables.entries()) {
    const t0 = performance.now();
    db.exec(
      t === "turn_steps"
        ? `INSERT INTO turn_steps (message_id, seq, kind, data_json)
           SELECT message_id, seq, kind,
                  CASE WHEN json_type(data_json, '$.decision.detail') IS NOT NULL
                       THEN json_remove(data_json, '$.decision.detail') ELSE data_json END
           FROM src.turn_steps ORDER BY rowid`
        : (copy[i] as string),
    );
    log(`B: ${t} ${Math.round(performance.now() - t0)} ms`);
  }
  db.exec("COMMIT");
  for (const s of ddl.filter((x) => !/CREATE TABLE/i.test(x))) db.exec(s);
  db.exec("DETACH src");
  db.pragma(`user_version = ${userVersion}`);
  db.pragma("journal_mode = WAL");
  db.close();
  renameSync(tmp, B);
}

/** B split in files: the 10 biggest tables each in their own file (attached), the rest in main. */
function buildC(dir: string, B: string): Row {
  const cdir = join(dir, "C");
  mkdirSync(cdir, { recursive: true });
  const bdb = openPlain(B);
  const ranked = tableStats(bdb)
    .sort((a, b) => b.bytes + b.index - (a.bytes + a.index))
    .map((t) => t.table);
  const tables = ranked.length;
  const attached = ranked.slice(0, 10);
  const rest = ranked.slice(10);
  bdb.close();
  const files: { file: string; tables: string[]; schema: string | null }[] = [
    { file: "main.db", tables: rest, schema: null },
    ...attached.map((t) => ({
      file: `${t}.db`,
      tables: [t],
      schema: `a_${t}`,
    })),
  ];
  for (const f of files) {
    const path = join(cdir, f.file);
    if (existsSync(path)) continue;
    const db = new Database(path);
    db.pragma("journal_mode = OFF");
    db.pragma("synchronous = OFF");
    db.exec(`ATTACH '${B}' AS src`);
    const src = new Database(B, { readonly: true });
    const { ddl, copy } = ddlOf(src, f.tables);
    src.close();
    for (const s of ddl.filter((x) => /CREATE TABLE/i.test(x))) db.exec(s);
    db.exec("BEGIN");
    for (const s of copy) db.exec(s);
    db.exec("COMMIT");
    for (const s of ddl.filter((x) => !/CREATE TABLE/i.test(x))) db.exec(s);
    db.exec("DETACH src");
    db.pragma("journal_mode = WAL");
    db.close();
  }
  for (const f of files) checkpoint(join(cdir, f.file));
  const sizes = Object.fromEntries(
    files.map((f) => [f.file, fileSize(join(cdir, f.file))]),
  );
  const out = {
    size: Object.values(sizes).reduce((s, n) => s + n, 0),
    tables,
    maxAttached: 10,
    files,
    sizes,
  };
  return out;
}

/** B with the records of tasks that ended more than 7 days before the snapshot in a history file. */
function buildD(dir: string, B: string): Row {
  const D = join(dir, "D.db");
  const H = join(dir, "D-history.db");
  const bdb = new Database(B, { readonly: true });
  const snapshot = one<{ at: string }>(
    bdb,
    "SELECT max(created_at) AS at FROM audit",
  ).at;
  const { ddl } = ddlOf(bdb, HISTORY_TABLES);
  bdb.close();
  const cutoff = new Date(Date.parse(snapshot) - 7 * DAY_MS).toISOString();
  if (!existsSync(D)) {
    rmSync(H, { force: true });
    const hist = new Database(H);
    for (const s of ddl) hist.exec(s);
    hist.close();
    copyOf(B, D);
    const db = new Database(D);
    db.pragma("journal_mode = OFF");
    db.pragma("synchronous = OFF");
    db.exec(`ATTACH '${H}' AS h`);
    db.exec(
      `CREATE TEMP TABLE old_tasks AS SELECT id, thread FROM tasks WHERE state IN ${ENDED} AND updated_at < '${cutoff}'`,
    );
    db.exec(
      "CREATE TEMP TABLE old_msgs AS SELECT id FROM messages WHERE thread IN (SELECT thread FROM old_tasks)",
    );
    db.exec("CREATE INDEX temp.old_msgs_id ON old_msgs (id)");
    const moves: [string, string][] = [
      ["messages", "id IN (SELECT id FROM old_msgs)"],
      ["turns", "message_id IN (SELECT id FROM old_msgs)"],
      ["turn_steps", "message_id IN (SELECT id FROM old_msgs)"],
      ["audit", "message_id IN (SELECT id FROM old_msgs)"],
      ["task_events", "task_id IN (SELECT id FROM old_tasks)"],
    ];
    const moved: Record<string, number> = {};
    for (const [t, where] of moves) {
      moved[t] = db
        .prepare(`INSERT INTO h.${t} SELECT * FROM main.${t} WHERE ${where}`)
        .run().changes;
      db.exec(`DELETE FROM main.${t} WHERE ${where}`);
    }
    log(`D: moved ${JSON.stringify(moved)} (tasks ended before ${cutoff})`);
    db.exec("DETACH h");
    db.exec("VACUUM");
    db.pragma("journal_mode = WAL");
    db.close();
    const h = new Database(H);
    h.pragma("journal_mode = WAL");
    h.close();
    merge(dir, "build.json", { Dmoved: moved, Dcutoff: cutoff });
  }
  checkpoint(D);
  checkpoint(H);
  const d = openPlain(D);
  const tables = tableStats(d);
  d.close();
  const h = openPlain(H);
  const hTables = tableStats(h);
  h.close();
  return {
    size: fileSize(D) + fileSize(H),
    main: fileSize(D),
    history: fileSize(H),
    cutoff,
    tables,
    hTables,
  };
}

// ---------- opening a variant ----------

type SqliteConn = {
  kind: "sqlite";
  variant: string;
  db: Db;
  close: () => void;
  tpl?: Templates;
};
type PgClient = {
  query: (
    sql: string,
    p?: unknown[],
  ) => Promise<{ rows: Row[]; rowCount: number | null }>;
  end: () => Promise<void>;
};
type PgConn = {
  kind: "pg";
  variant: string;
  client: PgClient;
  tpl?: Templates;
};
type Conn = SqliteConn | PgConn;

const sqliteFiles = (dir: string, v: string) =>
  v === "A" || v === "B" || v === "F" ? join(dir, `${v}.db`) : null;

function openSqlite(dir: string, v: string): SqliteConn {
  let db: Db;
  if (v === "C") {
    const files = readJson<{
      C?: { files: { file: string; schema: string | null }[] };
    }>(join(dir, "build.json"), {}).C?.files;
    if (!files) throw new Error("build C first");
    db = openPlain(join(dir, "C", "main.db"));
    for (const f of files.filter((x) => x.schema)) {
      db.exec(`ATTACH '${join(dir, "C", f.file)}' AS ${f.schema}`);
      db.pragma(`${f.schema}.synchronous = FULL`);
    }
  } else if (v === "D") {
    db = openPlain(join(dir, "D.db"));
    db.exec(`ATTACH '${join(dir, "D-history.db")}' AS h`);
    db.pragma("h.synchronous = FULL");
    for (const t of HISTORY_TABLES)
      db.exec(
        `CREATE TEMP VIEW ${t} AS SELECT * FROM main.${t} UNION ALL SELECT * FROM h.${t}`,
      );
  } else {
    db = openPlain(sqliteFiles(dir, v) as string);
    if (v === "F") {
      db.pragma("cache_size = -2000000");
      db.pragma("mmap_size = 3221225472");
      db.pragma("temp_store = MEMORY");
    }
  }
  return { kind: "sqlite", variant: v, db, close: () => db.close() };
}

function pgRequire(dir: string): {
  Client: new (c: object) => PgClient & { connect: () => Promise<void> };
} {
  return createRequire(join(dir, "package.json"))("pg");
}

async function openPg(dir: string, v: string): Promise<PgConn> {
  const { Client } = pgRequire(dir);
  const types = { getTypeParser: () => (s: string) => s };
  const client = new Client({
    ...PG,
    database: v === "EA" ? "bench_a" : "bench_b",
    types,
  });
  await client.connect();
  return { kind: "pg", variant: v, client };
}

// ---------- parameters shared by every variant ----------

type Params = {
  /** A recent turn of 60 or more steps; its first 60 are the commit workload's steps. */
  templateMsg: string;
  cutoff: string;
  recentThread: string;
  oldThread: string;
  recentSteps: number;
  oldSteps: number;
};

function pickParams(dir: string): Params {
  const path = join(dir, "params.json");
  const have = readJson<Params | null>(path, null);
  if (have) return have;
  const db = new Database(join(dir, "B.db"), { readonly: true });
  const snapshot = one<{ at: string }>(
    db,
    "SELECT max(created_at) AS at FROM audit",
  ).at;
  const cutoff = new Date(Date.parse(snapshot) - 7 * DAY_MS).toISOString();
  const threads = all<{
    thread: string;
    n: number;
    state: string;
    updated_at: string;
  }>(
    db,
    `SELECT m.thread AS thread, count(*) AS n, k.state, k.updated_at
     FROM turn_steps s JOIN messages m ON m.id = s.message_id JOIN tasks k ON k.thread = m.thread
     GROUP BY m.thread HAVING n <= 250 ORDER BY n DESC`,
  );
  db.close();
  const recent = threads.find((t) => t.updated_at >= cutoff);
  const old = threads.find(
    (t) =>
      t.updated_at < cutoff &&
      ["completed", "failed", "canceled"].includes(t.state),
  );
  if (!recent || !old) throw new Error("no thread to pick");
  // From A: a recent turn with 60+ steps none over 2 MB, so the commit carries today's detail.
  const adb = new Database(join(dir, "A.db"), { readonly: true });
  const tpl = one<{ message_id: string }>(
    adb,
    `SELECT message_id FROM turn_steps GROUP BY message_id
     HAVING count(*) >= 60 AND max(length(data_json)) <= 2000000 ORDER BY max(rowid) DESC LIMIT 1`,
  );
  adb.close();
  const p = {
    templateMsg: tpl.message_id,
    cutoff,
    recentThread: recent.thread,
    oldThread: old.thread,
    recentSteps: recent.n,
    oldSteps: old.n,
  };
  writeFileSync(path, JSON.stringify(p, null, 1));
  return p;
}

// ---------- measuring ----------

let tally: Tally | null = null;
const nativePrepare = Database.prototype.prepare;
// Counts the rows and text bytes every SELECT of the server's own code returns.
Database.prototype.prepare = function (this: Db, sql: string) {
  const st = nativePrepare.call(this, sql);
  const methods = st as unknown as Record<string, (...a: unknown[]) => unknown>;
  for (const m of ["all", "get"]) {
    const f = (methods[m] as (...a: unknown[]) => unknown).bind(st);
    methods[m] = (...a: unknown[]) => {
      const r = f(...a);
      if (tally)
        for (const row of Array.isArray(r) ? r : r ? [r] : [])
          count(tally, row as Row);
      return r;
    };
  }
  return st;
} as unknown as typeof nativePrepare;

function count(t: Tally, row: Row): void {
  t.rows++;
  for (const v of Object.values(row))
    t.bytes += typeof v === "string" || Buffer.isBuffer(v) ? v.length : 8;
}

const nativeParse = JSON.parse;
type ParseStat = { ms: number; bytes: number; calls: number };
function timedParse(stat: ParseStat): typeof JSON.parse {
  return (text: string, reviver?: (k: string, v: unknown) => unknown) => {
    const t = performance.now();
    try {
      return nativeParse(text, reviver);
    } finally {
      stat.ms += performance.now() - t;
      stat.bytes += text.length;
      stat.calls++;
    }
  };
}

const rchar = (): number => {
  try {
    return Number(
      /rchar: (\d+)/.exec(readFileSync("/proc/self/io", "utf8"))?.[1] ?? 0,
    );
  } catch {
    return 0;
  }
};

type Workload = {
  id: string;
  /** Variants the workload runs on; Postgres variants only where it is translated. */
  pg: boolean;
  run: (c: Conn, t: Tally, p: Params) => Promise<void>;
};

type Templates = { steps: { kind: string; data_json: string }[]; audit: Row[] };

async function pgq(
  c: PgConn,
  t: Tally,
  sql: string,
  p: unknown[] = [],
): Promise<Row[]> {
  const r = await c.client.query(sql, p);
  for (const row of r.rows) count(t, row);
  return r.rows;
}

const PG_SCORECARD = SCORECARD_FACTS_SQL.replaceAll("@since", "$1::text")
  .replaceAll("@team", "$2::int")
  .replaceAll("@id", "$3::text")
  .replace("p.team IS t.team", "p.team IS NOT DISTINCT FROM t.team");

const PG_ATTEMPTS = `CASE WHEN jsonb_typeof(data_json->'attempts') = 'array' THEN data_json->'attempts' ELSE '[]'::jsonb END`;
const PG_FACTS = `
  SELECT t.message_id AS message, t.agent, m.thread, t.created_at AS at, t.metrics_json, m.last_error AS error,
         coalesce(s.attempts, 0) AS attempts, coalesce(s.fallbacks, 0) AS fallbacks
  FROM turns t JOIN messages m ON m.id = t.message_id
  LEFT JOIN (
    SELECT message_id,
           sum(greatest(jsonb_array_length(${PG_ATTEMPTS}), 1)) AS attempts,
           sum((SELECT count(*) FROM jsonb_array_elements(${PG_ATTEMPTS}) WITH ORDINALITY a(v, ord)
                WHERE ord > 1 AND a.v->>'outcome' = 'ok')) AS fallbacks
    FROM turn_steps WHERE kind = 'model_call' GROUP BY message_id) s ON s.message_id = t.message_id
  WHERE ($1::text IS NULL OR t.created_at >= $1)
  ORDER BY t.created_at, m.seq`;

const parseAll = (rows: Row[], ...cols: string[]) => {
  for (const r of rows)
    for (const c of cols) if (r[c]) JSON.parse(r[c] as string);
};

async function pgThread(c: PgConn, t: Tally, thread: string): Promise<void> {
  const msgs = await pgq(
    c,
    t,
    "SELECT * FROM messages WHERE thread = $1 ORDER BY seq",
    [thread],
  );
  parseAll(msgs, "attempt_errors");
  for (const m of msgs) {
    const steps = await pgq(
      c,
      t,
      "SELECT kind, data_json::text AS data_json FROM turn_steps WHERE message_id = $1 ORDER BY seq",
      [m.id],
    );
    parseAll(steps, "data_json");
  }
}

function sqliteThread(c: SqliteConn, thread: string): void {
  const msgs = all<MessageRow>(
    c.db,
    "SELECT * FROM messages WHERE thread = ? ORDER BY seq",
    thread,
  ).map(toStored);
  const steps = new SqliteSteps(c.db);
  for (const m of msgs) steps.forMessage(m.id);
}

const WORKLOADS: Workload[] = [
  {
    id: "agent-details",
    pg: true,
    run: async (c, t) => {
      if (c.kind === "sqlite") {
        // The page read every step of these turns when this was measured (before ADR 0177).
        const steps = new SqliteSteps(c.db);
        for (const turn of agentActivity(c.db, "builder", 20).turns)
          steps.forMessage(turn.messageId);
        return;
      }
      await pgq(
        c,
        t,
        "SELECT thread, session_id, prompt_hash, updated_at FROM sessions WHERE agent = $1 ORDER BY updated_at DESC",
        ["builder"],
      );
      await pgq(
        c,
        t,
        "SELECT * FROM messages WHERE to_agent = $1 AND status IN ('queued', 'claimed') ORDER BY seq",
        ["builder"],
      );
      const turns = await pgq(
        c,
        t,
        `SELECT t.message_id, t.output_text, t.created_at, t.metrics_json, m.thread, m.from_agent, m.body
         FROM turns t JOIN messages m ON m.id = t.message_id
         WHERE t.agent = $1 ORDER BY t.created_at DESC, m.seq DESC LIMIT $2`,
        ["builder", 20],
      );
      parseAll(turns, "metrics_json");
      for (const r of turns) {
        parseAll(
          await pgq(
            c,
            t,
            "SELECT kind, data_json::text AS data_json FROM turn_steps WHERE message_id = $1 ORDER BY seq",
            [r.message_id],
          ),
          "data_json",
        );
        parseAll(
          await pgq(
            c,
            t,
            "SELECT * FROM audit WHERE message_id = $1 ORDER BY seq",
            [r.message_id],
          ),
          "args_json",
        );
      }
    },
  },
  {
    id: "metrics-facts",
    pg: true,
    run: async (c, t) => {
      if (c.kind === "sqlite") {
        readFacts(c.db, { kind: "all" }, undefined);
        return;
      }
      parseAll(await pgq(c, t, PG_FACTS, [null]), "metrics_json");
      await pgq(
        c,
        t,
        `SELECT id AS message, to_agent AS agent, thread, updated_at AS at, attempts, last_error AS error
        FROM messages WHERE status = 'failed' AND attempts > 0 AND to_agent <> 'human' AND to_agent NOT LIKE 'external:%'
        AND ($1::text IS NULL OR updated_at >= $1) ORDER BY updated_at, seq`,
        [null],
      );
      await pgq(
        c,
        t,
        "SELECT id, agent, thread, budget_usd, cost_usd, true AS in_range FROM tasks",
      );
    },
  },
  {
    id: "scorecard",
    pg: true,
    run: async (c, t) => {
      if (c.kind === "sqlite") {
        c.db
          .prepare(SCORECARD_FACTS_SQL)
          .all({ id: "builder", team: 0, since: null });
        return;
      }
      await pgq(c, t, PG_SCORECARD, [null, 0, "builder"]);
    },
  },
  {
    id: "task-list",
    pg: true,
    run: async (c, t) => {
      if (c.kind === "sqlite") {
        c.db
          .prepare(
            "SELECT * FROM tasks ORDER BY created_at DESC, rowid DESC LIMIT ?",
          )
          .all(100);
        return;
      }
      await pgq(
        c,
        t,
        "SELECT * FROM tasks ORDER BY created_at DESC, rowid DESC LIMIT $1",
        [100],
      );
    },
  },
  {
    id: "thread-recent",
    pg: true,
    run: async (c, t, p) =>
      c.kind === "sqlite"
        ? sqliteThread(c, p.recentThread)
        : pgThread(c, t, p.recentThread),
  },
  {
    id: "thread-old",
    pg: true,
    run: async (c, t, p) =>
      c.kind === "sqlite"
        ? sqliteThread(c, p.oldThread)
        : pgThread(c, t, p.oldThread),
  },
  { id: "commit", pg: true, run: (c, t, p) => commitTurn(c, t, p) },
];

// ---------- the turn commit ----------

let commitNo = 0;
const hot = (c: Conn, table: string) =>
  c.variant === "D" ? `main.${table}` : table;

/** The first 60 steps of one real recent turn and the 60 latest audit rows, the same in every variant. */
async function templates(c: Conn, p: Params): Promise<Templates> {
  if (c.tpl) return c.tpl;
  const text = c.kind === "pg" ? "::text AS data_json" : "";
  const stepSql = `SELECT kind, data_json${text} FROM turn_steps WHERE message_id = ${c.kind === "pg" ? "$1" : "?"} ORDER BY seq LIMIT 60`;
  const auditSql = `SELECT ${AUDIT_COLS.join(", ")} FROM ${hot(c, "audit")} ORDER BY seq DESC LIMIT 60`;
  if (c.kind === "sqlite") {
    c.tpl = {
      steps: all(c.db, stepSql, p.templateMsg),
      audit: all(c.db, auditSql),
    };
  } else {
    c.tpl = {
      steps: (await c.client.query(stepSql, [p.templateMsg]))
        .rows as Templates["steps"],
      audit: (await c.client.query(auditSql)).rows,
    };
  }
  return c.tpl;
}

const AUDIT_COLS = [
  "agent",
  "action",
  "args_json",
  "decision",
  "rule",
  "created_at",
  "facts_json",
  "base_decision",
  "base_rule",
  "layer",
  "rules_version",
  "action_term",
];
const MSG_COLS =
  "id, thread, from_agent, to_agent, kind, body, hops, status, attempts, created_at, updated_at";

async function commitTurn(c: Conn, t: Tally, p: Params): Promise<void> {
  const tpl = await templates(c, p);
  const id = `bench-${c.variant}-${++commitNo}`;
  const at = new Date().toISOString();
  const metrics = JSON.stringify({ bench: true });
  if (c.kind === "sqlite") {
    const tableOf = (n: string) => hot(c, n);
    const db = c.db;
    const insMsg = db.prepare(
      `INSERT INTO ${tableOf("messages")} (${MSG_COLS}) VALUES (?, 'bench', 'builder', 'lead', 'reply', 'bench', 0, 'done', 1, ?, ?)`,
    );
    const insTurn = db.prepare(
      `INSERT INTO ${tableOf("turns")} (message_id, agent, output_text, tool_calls_json, created_at, metrics_json) VALUES (?, 'builder', 'bench', '[]', ?, ?)`,
    );
    const insStep = db.prepare(
      `INSERT INTO ${tableOf("turn_steps")} (message_id, seq, kind, data_json) VALUES (?, ?, ?, ?)`,
    );
    const insAudit = db.prepare(
      `INSERT INTO ${tableOf("audit")} (${AUDIT_COLS.join(", ")}, message_id) VALUES (${AUDIT_COLS.map(() => "?").join(", ")}, ?)`,
    );
    const insEvent = db.prepare(
      `INSERT INTO ${tableOf("task_events")} (task_id, seq, type, data_json, created_at) VALUES (?, 1, 'bench', '{}', ?)`,
    );
    t.rows = 1 + 1 + tpl.steps.length + tpl.audit.length + 1;
    t.bytes = tpl.steps.reduce((s, x) => s + x.data_json.length, 0);
    db.transaction(() => {
      insMsg.run(id, at, at);
      insTurn.run(id, at, metrics);
      tpl.steps.forEach((s, i) => {
        insStep.run(id, i, s.kind, s.data_json);
      });
      for (const a of tpl.audit)
        insAudit.run(...AUDIT_COLS.map((k) => a[k] ?? null), id);
      insEvent.run(id, at);
    })();
    // The run is cleaned outside the timed part by the caller through cleanup().
    pendingCleanup.push(() => {
      for (const [tbl, col] of [
        ["messages", "id"],
        ["turns", "message_id"],
        ["turn_steps", "message_id"],
        ["audit", "message_id"],
        ["task_events", "task_id"],
      ] as const)
        db.prepare(`DELETE FROM ${tableOf(tbl)} WHERE ${col} = ?`).run(id);
    });
    return;
  }
  const cl = c.client;
  t.rows = 1 + 1 + tpl.steps.length + tpl.audit.length + 1;
  t.bytes = tpl.steps.reduce((s, x) => s + x.data_json.length, 0);
  await cl.query("BEGIN");
  await cl.query(
    `INSERT INTO messages (${MSG_COLS}) VALUES ($1, 'bench', 'builder', 'lead', 'reply', 'bench', 0, 'done', 1, $2, $2)`,
    [id, at],
  );
  // (seq comes from the identity column, as AUTOINCREMENT does in SQLite)
  await cl.query(
    "INSERT INTO turns (message_id, agent, output_text, tool_calls_json, created_at, metrics_json) VALUES ($1, 'builder', 'bench', '[]', $2, $3)",
    [id, at, metrics],
  );
  for (const [i, s] of tpl.steps.entries())
    await cl.query(
      "INSERT INTO turn_steps (message_id, seq, kind, data_json) VALUES ($1, $2, $3, $4::jsonb)",
      [id, i, s.kind, s.data_json],
    );
  for (const a of tpl.audit)
    await cl.query(
      `INSERT INTO audit (${AUDIT_COLS.join(", ")}, message_id) VALUES (${AUDIT_COLS.map((_, i) => `$${i + 1}`).join(", ")}, $${AUDIT_COLS.length + 1})`,
      [...AUDIT_COLS.map((k) => a[k] ?? null), id],
    );
  await cl.query(
    "INSERT INTO task_events (task_id, seq, type, data_json, created_at) VALUES ($1, 1, 'bench', '{}', $2)",
    [id, at],
  );
  await cl.query("COMMIT");
  pendingCleanup.push(async () => {
    for (const [tbl, col] of [
      ["messages", "id"],
      ["turns", "message_id"],
      ["turn_steps", "message_id"],
      ["audit", "message_id"],
      ["task_events", "task_id"],
    ])
      await cl.query(`DELETE FROM ${tbl} WHERE ${col} = $1`, [id]);
  });
}

const pendingCleanup: (() => unknown)[] = [];

// ---------- the run loop ----------

type Sample = {
  ts: string;
  variant: string;
  workload: string;
  run: number;
  ms: number;
  parseMs: number;
  parseKB: number;
  parseCalls: number;
  rows: number;
  kb: number;
  readKB: number | null;
  load1: number;
};

async function pgBlocks(c: PgConn): Promise<number | null> {
  try {
    await c.client.query("SELECT pg_stat_force_next_flush()");
    const r = await c.client.query(
      "SELECT blks_read + blks_hit AS b FROM pg_stat_database WHERE datname = current_database()",
    );
    return Number(r.rows[0]?.b);
  } catch {
    return null;
  }
}

async function sample(
  c: Conn,
  w: Workload,
  run: number,
  p: Params,
): Promise<Sample> {
  const t: Tally = { rows: 0, bytes: 0 };
  const parse: ParseStat = { ms: 0, bytes: 0, calls: 0 };
  const io0 = rchar();
  const pg0 = c.kind === "pg" ? await pgBlocks(c) : null;
  tally = t;
  JSON.parse = timedParse(parse);
  const t0 = performance.now();
  let ms = 0;
  try {
    await w.run(c, t, p);
  } finally {
    ms = performance.now() - t0;
    JSON.parse = nativeParse;
    tally = null;
  }
  let readKB: number | null = null;
  if (c.kind === "sqlite") readKB = (rchar() - io0) / 1024;
  else {
    const pg1 = await pgBlocks(c);
    if (pg0 !== null && pg1 !== null) readKB = ((pg1 - pg0) * 8192) / 1024;
  }
  while (pendingCleanup.length) await (pendingCleanup.pop() as () => unknown)();
  return {
    ts: new Date().toISOString(),
    variant: c.variant,
    workload: w.id,
    run,
    ms,
    parseMs: parse.ms,
    parseKB: parse.bytes / 1024,
    parseCalls: parse.calls,
    rows: t.rows,
    kb: t.bytes / 1024,
    readKB,
    load1: os.loadavg()[0] as number,
  };
}

async function openConn(dir: string, v: string): Promise<Conn> {
  return v === "EA" || v === "EB" ? openPg(dir, v) : openSqlite(dir, v);
}

async function run(o: Opts): Promise<void> {
  const p = pickParams(o.dir);
  const out = join(o.dir, "results.jsonl");
  let dropped = "not tried";
  try {
    writeFileSync("/proc/sys/vm/drop_caches", "3");
    dropped = "dropped";
  } catch (e) {
    dropped = `denied: ${(e as NodeJS.ErrnoException).code}`;
  }
  merge(o.dir, "meta.json", {
    dropCaches: dropped,
    memTotalGB: os.totalmem() / 1e9,
    cpus: os.cpus().length,
    node: process.version,
    lastRunAt: new Date().toISOString(),
    loadAtStart: os.loadavg(),
  });
  log(
    `drop_caches: ${dropped}; load ${os
      .loadavg()
      .map((x) => x.toFixed(1))
      .join(" ")}`,
  );
  for (const wid of o.workloads) {
    const w = WORKLOADS.find((x) => x.id === wid);
    if (!w) throw new Error(`unknown workload ${wid}`);
    const conns: Conn[] = [];
    for (const v of o.variants) {
      if ((v === "EA" || v === "EB") && !w.pg) continue;
      conns.push(await openConn(o.dir, v));
    }
    for (const c of conns) if (wid === "commit") await templates(c, p);
    for (let r = 0; r <= o.rounds; r++) {
      const order = conns.map((_, i) => conns[(i + r) % conns.length] as Conn);
      for (const c of order) {
        const s = await sample(c, w, r, p);
        appendFileSync(out, `${JSON.stringify(s)}\n`);
        if (r === 0 || r === o.rounds)
          log(
            `${wid} ${c.variant} run ${r}: ${s.ms.toFixed(1)} ms (parse ${s.parseMs.toFixed(1)}), rows ${s.rows}, load ${s.load1.toFixed(1)}`,
          );
      }
    }
    for (const c of conns) {
      if (c.kind === "sqlite") c.close();
      else await c.client.end();
    }
  }
}

// ---------- Postgres load ----------

const PG_TYPES: Record<string, string> = {
  TEXT: "text",
  INTEGER: "bigint",
  REAL: "double precision",
  BLOB: "bytea",
};

async function pgLoad(o: Opts, which: string): Promise<void> {
  const { Client } = pgRequire(o.dir);
  const srcFile = join(o.dir, `${which}.db`);
  const dbName = which === "A" ? "bench_a" : "bench_b";
  const admin = new Client({ ...PG, database: "postgres" });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
  await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();
  const c = new Client({ ...PG, database: dbName });
  await c.connect();
  const sdb = new Database(srcFile);
  const tables = all<{ name: string }>(
    sdb,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  ).map((t) => t.name);
  const t0 = performance.now();
  let nul = 0;
  let refused = 0;
  // jsonb refuses \u0000 and a lone surrogate escape, which SQLite's JSON text allows.
  const lone =
    /\\ud[89ab][0-9a-f]{2}(?!\\ud[c-f][0-9a-f]{2})|(?<!\\ud[89ab][0-9a-f]{2})\\ud[c-f][0-9a-f]{2}/gi;
  const clean = (s: string) => {
    if (!s.includes("\u0000") && !/\\u0000|\\ud[89a-f]/i.test(s)) return s;
    const fixed = s
      .replaceAll("\u0000", "")
      .replaceAll("\\u0000", "")
      .replace(lone, "\\ufffd");
    if (fixed !== s) nul++;
    return fixed;
  };
  for (const t of tables) {
    const cols = all<{
      name: string;
      type: string;
      notnull: number;
      pk: number;
    }>(sdb, `PRAGMA table_info(${q(t)})`);
    const pks = cols.filter((x) => x.pk > 0).sort((a, b) => a.pk - b.pk);
    const intPk = pks.length === 1 && pks[0]?.type.toUpperCase() === "INTEGER";
    const colSql = cols.map((x) => {
      const type =
        t === "turn_steps" && x.name === "data_json"
          ? "jsonb"
          : (PG_TYPES[x.type.toUpperCase().split(" ")[0] as string] ?? "text");
      if (intPk && x.pk > 0)
        return `${q(x.name)} bigint GENERATED BY DEFAULT AS IDENTITY`;
      return `${q(x.name)} ${type}${x.notnull || x.pk ? " NOT NULL" : ""}`;
    });
    if (!intPk) colSql.push("rowid bigint");
    if (pks.length)
      colSql.push(`PRIMARY KEY (${pks.map((x) => q(x.name)).join(", ")})`);
    await c.query(`CREATE TABLE ${q(t)} (${colSql.join(", ")})`);
    const names = cols.map((x) => x.name);
    const insertCols = [...names.map(q), ...(intPk ? [] : ["rowid"])];
    const per =
      t === "turn_steps"
        ? 40
        : Math.max(1, Math.min(500, Math.floor(30000 / insertCols.length)));
    let last = -1;
    let n = 0;
    for (;;) {
      const rows = all<Row>(
        sdb,
        `SELECT rowid AS __rowid, * FROM ${q(t)} WHERE rowid > ? ORDER BY rowid LIMIT ?`,
        last,
        per,
      );
      if (rows.length === 0) break;
      last = rows[rows.length - 1]?.__rowid as number;
      const params: unknown[] = [];
      const tuples = rows.map((r) => {
        const vals = [...names.map((k) => r[k]), ...(intPk ? [] : [r.__rowid])];
        return `(${vals
          .map((v, i) => {
            // Only jsonb needs the escapes cleaned; a text column refuses just a real NUL.
            const json = t === "turn_steps" && insertCols[i] === '"data_json"';
            params.push(
              typeof v !== "string"
                ? v
                : json
                  ? clean(v)
                  : v.replaceAll("\u0000", ""),
            );
            return `$${params.length}${t === "turn_steps" && insertCols[i] === '"data_json"' ? "::jsonb" : ""}`;
          })
          .join(", ")})`;
      });
      try {
        await c.query(
          `INSERT INTO ${q(t)} (${insertCols.join(", ")}) VALUES ${tuples.join(", ")}`,
          params,
        );
        n += rows.length;
      } catch (e) {
        if (t !== "turn_steps") throw e;
        // Find the rows jsonb refuses: row by row, and say why.
        for (const [k, r] of rows.entries()) {
          const w = tuples[k] as string;
          const own = w.replace(
            /\$\d+/g,
            (m) => `$${Number(m.slice(1)) - k * insertCols.length}`,
          );
          try {
            await c.query(
              `INSERT INTO ${q(t)} (${insertCols.join(", ")}) VALUES ${own}`,
              params.slice(k * insertCols.length, (k + 1) * insertCols.length),
            );
            n++;
          } catch (e2) {
            const text = String(r.data_json);
            log(
              `jsonb refused ${r.message_id}/${r.seq} (${text.length} chars): ${(e2 as Error).message} ${JSON.stringify((e2 as { detail?: string }).detail)} ${JSON.stringify(text.slice(0, 80))}`,
            );
            refused++;
          }
        }
      }
    }
    log(
      `pg ${dbName}.${t}: ${n} rows, ${((performance.now() - t0) / 1000).toFixed(0)} s`,
    );
  }
  // The same indexes as SQLite (explicit ones and UNIQUE constraints), then ANALYZE.
  for (const i of all<{ sql: string }>(
    sdb,
    "SELECT sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL",
  ))
    await c.query(i.sql);
  for (const t of tables)
    for (const ix of all<{ name: string; unique: number; origin: string }>(
      sdb,
      `PRAGMA index_list(${q(t)})`,
    ).filter((x) => x.origin === "u")) {
      const cols = all<{ name: string }>(
        sdb,
        `PRAGMA index_info(${q(ix.name)})`,
      ).map((x) => q(x.name));
      await c.query(
        `CREATE UNIQUE INDEX ${q(`${t}_${cols.length}_uq`)} ON ${q(t)} (${cols.join(", ")})`,
      );
    }
  for (const [t, col] of [
    ["messages", "seq"],
    ["audit", "seq"],
    ["gate_traces", "id"],
  ] as const)
    await c.query(
      `SELECT setval(pg_get_serial_sequence('${t}', '${col}'), coalesce((SELECT max(${q(col)}) FROM ${q(t)}), 1))`,
    );
  await c.query("ANALYZE");
  const info = {
    version: (await c.query("SHOW server_version")).rows[0],
    shared_buffers: (await c.query("SHOW shared_buffers")).rows[0],
    work_mem: (await c.query("SHOW work_mem")).rows[0],
    fsync: (await c.query("SHOW fsync")).rows[0],
    synchronous_commit: (await c.query("SHOW synchronous_commit")).rows[0],
    size: Number(
      (await c.query("SELECT pg_database_size(current_database()) AS s"))
        .rows[0]?.s,
    ),
    tables: (
      await c.query(
        "SELECT relname AS table, pg_total_relation_size(oid) AS bytes, reltuples::bigint AS rows FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace ORDER BY 2 DESC",
      )
    ).rows,
    nulStripped: nul,
    jsonbRefused: refused,
    loadSeconds: (performance.now() - t0) / 1000,
  };
  merge(o.dir, "build.json", { [which === "A" ? "EA" : "EB"]: info });
  log(JSON.stringify({ ...info, tables: undefined }));
  sdb.close();
  await c.end();
}

// ---------- growth ----------

function growth(o: Opts): void {
  const db = new Database(join(o.dir, "B.db"), { readonly: true });
  const day = (col: string) => `substr(${col}, 1, 10)`;
  const parts: [string, string][] = [
    [
      "steps",
      `SELECT ${day("t.created_at")} AS d, sum(length(s.data_json) + 40) AS b FROM turns t JOIN turn_steps s ON s.message_id = t.message_id GROUP BY 1`,
    ],
    [
      "audit",
      `SELECT ${day("created_at")} AS d, sum(length(args_json) + length(rule) + length(action) + coalesce(length(facts_json), 0) + coalesce(length(action_term), 0) + 120) AS b FROM audit GROUP BY 1`,
    ],
    [
      "traces",
      `SELECT ${day("created_at")} AS d, sum(length(trace_gz)) AS b FROM gate_traces GROUP BY 1`,
    ],
    [
      "events",
      `SELECT ${day("created_at")} AS d, sum(length(data_json) + 60) AS b FROM task_events GROUP BY 1`,
    ],
    [
      "messages",
      `SELECT ${day("created_at")} AS d, sum(length(body) + 250) AS b FROM messages GROUP BY 1`,
    ],
    [
      "tasks",
      `SELECT ${day("created_at")} AS d, sum(length(input) + coalesce(length(result), 0) + 250) AS b FROM tasks GROUP BY 1`,
    ],
    [
      "turns",
      `SELECT ${day("created_at")} AS d, sum(length(output_text) + length(tool_calls_json) + coalesce(length(metrics_json), 0) + 80) AS b FROM turns GROUP BY 1`,
    ],
  ];
  const perDay = new Map<string, Record<string, number>>();
  for (const [name, sql] of parts)
    for (const r of all<{ d: string; b: number }>(db, sql)) {
      const row = perDay.get(r.d) ?? {};
      row[name] = r.b;
      perDay.set(r.d, row);
    }
  db.close();
  const days = [...perDay.keys()].sort();
  const payload = days.map((d) =>
    Object.values(perDay.get(d) as Record<string, number>).reduce(
      (s, n) => s + n,
      0,
    ),
  );
  const total = payload.reduce((s, n) => s + n, 0);
  const size = fileSize(join(o.dir, "B.db"));
  const k = size / total;
  const rate = (from: string, to: string) => {
    const span = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
    const sum = days.reduce(
      (s, d, i) => (d >= from && d <= to ? s + (payload[i] as number) : s),
      0,
    );
    return { calendarDays: span, bytesPerMonth: ((sum * k) / span) * 30 };
  };
  const last = days[days.length - 1] as string;
  const lastWeekFrom = new Date(Date.parse(last) - 6 * DAY_MS)
    .toISOString()
    .slice(0, 10);
  const out = {
    bSize: size,
    payloadTotal: total,
    overheadFactor: k,
    activeDays: days.length,
    perMonth: {
      sinceDec8: rate("2026-12-08", last),
      last7days: rate(lastWeekFrom, last),
      busiest7days: rate("2026-12-15", "2026-12-21"),
    },
    perDay: days.map((d, i) => ({
      day: d,
      mb: ((payload[i] as number) * k) / 1e6,
      ...perDay.get(d),
    })),
  };
  merge(o.dir, "growth.json", out);
  log(JSON.stringify(out.perMonth, null, 1));
}

// ---------- report ----------

function report(o: Opts): void {
  const lines = readFileSync(join(o.dir, "results.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as Sample);
  const build = readJson<Record<string, { size?: number }>>(
    join(o.dir, "build.json"),
    {},
  );
  const meta = readJson<Row>(join(o.dir, "meta.json"), {});
  const out: string[] = [];
  const f = (n: number, d = 1) => (Number.isNaN(n) ? "-" : n.toFixed(d));
  out.push("| variant | file MB |", "|---|---|");
  for (const [v, s] of Object.entries(build))
    if (s && typeof s === "object" && "size" in s && s.size)
      out.push(`| ${v} | ${mb(s.size)} |`);
  for (const wid of WORKLOADS.map((w) => w.id)) {
    const ws = lines.filter((l) => l.workload === wid);
    if (!ws.length) continue;
    out.push(
      "",
      `### ${wid}`,
      "",
      "| variant | first ms | warm n | median ms | p95 ms | max ms | parse median ms | parse KB | rows | KB returned | read KB (median) | load1 (mean) |",
      "|---|---|---|---|---|---|---|---|---|---|---|---|",
    );
    for (const v of ["A", "B", "C", "D", "EB", "EA", "F"]) {
      const vs = ws.filter((l) => l.variant === v);
      if (!vs.length) continue;
      const first = vs.find((l) => l.run === 0);
      const warm = vs.filter((l) => l.run > 0);
      const med = (k: keyof Sample) =>
        percentile(
          warm.map((l) => l[k] as number),
          50,
        );
      out.push(
        `| ${v} | ${f(first?.ms ?? Number.NaN)} | ${warm.length} | ${f(med("ms"), 2)} | ${f(
          percentile(
            warm.map((l) => l.ms),
            95,
          ),
          2,
        )} | ${f(Math.max(...warm.map((l) => l.ms)), 2)} | ${f(med("parseMs"), 2)} | ${f(med("parseKB"), 0)} | ${f(med("rows"), 0)} | ${f(med("kb"), 0)} | ${f(med("readKB"), 0)} | ${f(warm.reduce((s, l) => s + l.load1, 0) / Math.max(1, warm.length), 1)} |`,
      );
    }
  }
  out.push("", `meta: ${JSON.stringify(meta)}`);
  const text = out.join("\n");
  writeFileSync(join(o.dir, "report.md"), text);
  log(text);
}

// ---------- entry ----------

export async function main(argv: string[]): Promise<void> {
  const [cmd = "", ...rest] = argv;
  const flag = (name: string, d: string) => {
    const i = rest.indexOf(`--${name}`);
    return i >= 0 ? (rest[i + 1] ?? d) : d;
  };
  const positional = rest[0]?.startsWith("--") ? undefined : rest[0];
  const o: Opts = {
    dir: flag("dir", DEFAULT_DIR),
    variants: flag("variants", positional ?? "A,B,C,D,F,EB").split(","),
    workloads: flag("workloads", WORKLOADS.map((w) => w.id).join(",")).split(
      ",",
    ),
    rounds: Number(flag("rounds", "25")),
  };
  if (cmd === "build")
    build({ ...o, variants: (positional ?? "A,F,B,C,D").split(",") });
  else if (cmd === "pg-load") await pgLoad(o, positional ?? "B");
  else if (cmd === "run") await run(o);
  else if (cmd === "clear")
    rmSync(join(o.dir, "results.jsonl"), { force: true });
  else if (cmd === "growth") growth(o);
  else if (cmd === "report") report(o);
  else log("usage: storage-bench.ts build | pg-load | run | growth | report");
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  main(process.argv.slice(2)).catch((e) => {
    log(e instanceof Error ? (e.stack ?? e.message) : String(e));
    process.exitCode = 1;
  });
}
