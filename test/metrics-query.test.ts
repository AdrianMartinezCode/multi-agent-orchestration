// The metrics pick the turns in range first and count model attempts only for
// those. The numbers must be the ones of grouping every step ever stored.
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type MetricsScope,
  readFacts,
} from "../src/adapters/sqlite/queries/metrics-facts.ts";
import { metricsTurns } from "../src/adapters/sqlite/queries/metrics-rollup.ts";
import { openDatabase } from "../src/adapters/sqlite/schema.ts";
import { metricsTurnRows } from "../src/core/app/queries/metrics-series.ts";
import type { TurnFact } from "../src/ports/store/metrics-facts.ts";
import { MIDDLE, plansOf, seedHistory } from "./history-db.ts";

/** The turns as they were read before: every step grouped, then joined. */
function groupedTurns(
  db: Database.Database,
  scope: MetricsScope,
  since: string | undefined,
): TurnFact[] {
  const rows = db
    .prepare(
      `SELECT t.message_id AS message, t.agent, m.thread, t.created_at AS at,
              t.metrics_json, m.last_error AS error,
              coalesce(s.attempts, 0) AS attempts, coalesce(s.fallbacks, 0) AS fallbacks
       FROM turns t
       JOIN messages m ON m.id = t.message_id
       LEFT JOIN (
         SELECT message_id,
                sum(max(coalesce(json_array_length(data_json, '$.attempts'), 0), 1)) AS attempts,
                sum((SELECT count(*) FROM json_each(data_json, '$.attempts') a
                     WHERE a.key > 0 AND json_extract(a.value, '$.outcome') = 'ok')) AS fallbacks
         FROM turn_steps WHERE kind = 'model_call' GROUP BY message_id
       ) s ON s.message_id = t.message_id
       WHERE (@since IS NULL OR t.created_at >= @since)
         AND (@thread IS NULL OR m.thread = @thread)
         AND (@agent IS NULL OR t.agent = @agent)
       ORDER BY t.created_at, m.seq`,
    )
    .all({
      since: since ?? null,
      thread: scope.kind === "thread" ? scope.id : null,
      agent: scope.kind === "agent" ? scope.id : null,
    }) as (Omit<TurnFact, "metrics" | "error"> & {
    metrics_json: string | null;
    error: string | null;
  })[];
  return rows.map(({ metrics_json, error, ...t }) => ({
    ...t,
    ...(error && { error }),
    ...(metrics_json && { metrics: JSON.parse(metrics_json) }),
  }));
}

let db: Database.Database;
beforeEach(() => {
  db = openDatabase(":memory:");
  seedHistory(db);
});
afterEach(() => db.close());

const SCOPES: MetricsScope[] = [
  { kind: "all" },
  { kind: "thread", id: "t1" },
  { kind: "agent", id: "ada" },
];

describe("readFacts", () => {
  it.each(
    SCOPES.flatMap((scope) =>
      [undefined, MIDDLE].map((since) => ({ scope, since })),
    ),
  )("counts what grouping every step counted: $scope $since", (c) => {
    const { turns } = readFacts(db, c.scope, c.since);
    expect(turns.length).toBeGreaterThan(0);
    expect(turns).toEqual(groupedTurns(db, c.scope, c.since));
  });

  it("keeps only the newest turns and failures up to the limit", () => {
    const all = readFacts(db, { kind: "all" }, undefined);
    expect(all.fails.length).toBeGreaterThan(5);
    // Newest first, equal times in stored order; then back to oldest first.
    const newest = [...all.fails]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 5)
      .sort((a, b) => a.at.localeCompare(b.at));

    const cut = readFacts(db, { kind: "all" }, undefined, { limit: 5 });
    expect(cut.turns.length).toBeLessThanOrEqual(5);
    expect(cut.fails).toHaveLength(5);
    expect(cut.fails).toEqual(newest);
  });

  it("reads the steps by message, never all of them", () => {
    const plan = plansOf(db, () => readFacts(db, { kind: "all" }, MIDDLE));
    expect(plan.filter((d) => /^SCAN (s|turn_steps|t)$/.test(d))).toEqual([]);
    expect(plan.filter((d) => /^SCAN turn_steps/.test(d))).toEqual([]);
    expect(plan.some((d) => d.includes("turns_created"))).toBe(true);
  });
});

describe("metricsTurns", () => {
  it.each([0, 1, 5, 50, 1000])("returns the newest %i rows as before", (n) => {
    for (const agent of [undefined, "ada"]) {
      for (const thread of [undefined, "t1"]) {
        for (const since of [undefined, MIDDLE]) {
          const scope: MetricsScope = agent
            ? { kind: "agent", id: agent }
            : thread
              ? { kind: "thread", id: thread }
              : { kind: "all" };
          const inThread = (f: { thread: string }) =>
            thread === undefined || f.thread === thread;
          const expected = metricsTurnRows(
            {
              turns: groupedTurns(db, scope, since).filter(inThread),
              fails: readFacts(db, scope, since).fails.filter(inThread),
              tasks: [],
            },
            n,
          );
          expect(
            metricsTurns(db, {
              ...(agent && { agent }),
              ...(thread && { thread }),
              ...(since && { since }),
              limit: n,
            }).rows,
          ).toEqual(expected);
        }
      }
    }
  });

  it("applies the limit in the query", () => {
    const plan = plansOf(db, () => metricsTurns(db, { limit: 5 }));
    expect(plan.some((d) => d.includes("turns_created"))).toBe(true);
    expect(plan.filter((d) => /^SCAN turn_steps/.test(d))).toEqual([]);
  });
});
