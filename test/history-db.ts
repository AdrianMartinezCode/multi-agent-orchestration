// A small random history with many equal times, for tests that compare a read
// with a slower reference query, and the query plans a read runs.
import type Database from "better-sqlite3";

const AGENTS = ["ada", "bob", "cy"];
export const THREADS = ["t1", "t2", "t3", "t4"];

const at = (n: number) =>
  new Date(Date.UTC(2026, 11, 1) + n * 1000).toISOString();

/** A time inside the seeded history: about a third of the rows are later. */
export const MIDDLE = at(20);

/** Fills `db` with messages, decisions, turns (stored out of message order) and steps. */
export function seedHistory(db: Database.Database, messages = 160): void {
  let seed = 11;
  const rnd = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * n);
  };
  const message = db.prepare(
    `INSERT INTO messages (id, thread, from_agent, to_agent, kind, body, hops, status,
                           attempts, last_error, created_at, updated_at)
     VALUES (?, ?, 'human', ?, 'task', 'hi', 0, ?, ?, ?, ?, ?)`,
  );
  const audit = db.prepare(
    `INSERT INTO audit (agent, action, args_json, decision, rule, message_id, created_at)
     VALUES (?, 'bash', '{}', 'allow', 'r', ?, ?)`,
  );
  const turn = db.prepare(
    `INSERT INTO turns (message_id, agent, output_text, tool_calls_json, created_at, metrics_json)
     VALUES (?, ?, 'ok', '[]', ?, ?)`,
  );
  const step = db.prepare(
    "INSERT INTO turn_steps (message_id, seq, kind, data_json) VALUES (?, ?, ?, ?)",
  );
  const ids: string[] = [];
  for (let i = 0; i < messages; i++) {
    const id = `m${i}`;
    const failed = rnd(5) === 0;
    message.run(
      id,
      THREADS[rnd(THREADS.length)],
      AGENTS[rnd(3)],
      failed ? "failed" : "done",
      rnd(3),
      rnd(4) === 0 ? "boom" : null,
      at(rnd(30)),
      at(rnd(30)),
    );
    ids.push(id);
    for (let a = rnd(3); a > 0; a--) {
      audit.run(AGENTS[rnd(3)], rnd(6) === 0 ? null : id, at(rnd(30)));
    }
  }
  // A turn whose message is gone is in no list.
  turn.run("gone", "ada", at(29), null);
  ids.sort(() => rnd(3) - 1);
  for (const id of ids) {
    if (rnd(4) === 0) continue;
    const metrics = {
      inputTokens: rnd(100),
      cachedTokens: 1,
      outputTokens: 2,
      durationMs: rnd(900),
      costUsd: rnd(100) / 100,
      model: `m${rnd(2)}`,
    };
    turn.run(
      id,
      AGENTS[rnd(3)],
      at(rnd(30)),
      rnd(5) === 0 ? null : JSON.stringify(metrics),
    );
    for (let s = rnd(5); s > 0; s--) {
      const attempts = Array.from({ length: rnd(4) }, () => ({
        outcome: rnd(2) ? "ok" : "error",
      }));
      step.run(
        id,
        s,
        rnd(3) === 0 ? "tool_call" : "model_call",
        JSON.stringify(rnd(4) === 0 ? {} : { attempts }),
      );
    }
  }
}

/** The plan lines of every `all` query `run` makes on `db`. */
export function plansOf(db: Database.Database, run: () => unknown): string[] {
  const prepare = db.prepare.bind(db) as (sql: string) => Database.Statement;
  const lines: string[] = [];
  const spy = (sql: string) => {
    const st = prepare(sql);
    const all = st.all.bind(st);
    st.all = (...params: unknown[]) => {
      const plan = prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params);
      lines.push(...(plan as { detail: string }[]).map((p) => p.detail));
      return all(...params);
    };
    return st;
  };
  Object.assign(db, { prepare: spy });
  try {
    run();
  } finally {
    Object.assign(db, { prepare });
  }
  return lines;
}
