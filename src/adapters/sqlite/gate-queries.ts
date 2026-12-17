// The gate pages' reads of the audit table (ADR 0153): decisions with filters
// and a cursor, one decision, the files of an audited rules version, and how
// many decisions a rule changed.

import type Database from "better-sqlite3";
import type { GateDecision, GateLayer } from "../../core/domain/gate.ts";
import type {
  GateDecisionFilter,
  GateDecisionRow,
  GateQueries,
} from "../../ports/store/gate.ts";

type Row = {
  seq: number;
  created_at: string;
  agent: string;
  action: string;
  decision: GateDecision;
  rule: string;
  message_id: string | null;
  thread: string | null;
  action_term: string | null;
  facts_json: string | null;
  base_decision: GateDecision | null;
  base_rule: string | null;
  layer: GateLayer | null;
  rules_version: string | null;
  trace_id: number | null;
};

const SELECT = `SELECT a.seq, a.created_at, a.agent, a.action, a.decision, a.rule, a.message_id,
  m.thread, a.action_term, a.facts_json, a.base_decision, a.base_rule, a.layer, a.rules_version, a.trace_id
  FROM audit a LEFT JOIN messages m ON m.id = a.message_id`;

const toRow = (r: Row): GateDecisionRow => ({
  id: r.seq,
  at: r.created_at,
  agent: r.agent,
  threadId: r.thread,
  messageId: r.message_id,
  kind: r.action,
  term: r.action_term,
  decision: r.decision,
  rule: r.rule,
  base:
    r.base_decision && r.base_rule
      ? { decision: r.base_decision, rule: r.base_rule }
      : null,
  layer: r.layer,
  facts: r.facts_json ? (JSON.parse(r.facts_json) as string[]) : [],
  rulesVersion: r.rules_version,
  traceId: r.trace_id,
});

/** `%` and `_` in a LIKE pattern taken literally (ESCAPE '\'). */
const literal = (s: string) => s.replace(/[\\%_]/g, "\\$&");

export class SqliteGateQueries implements GateQueries {
  constructor(private readonly db: Database.Database) {}

  gateDecisions(f: GateDecisionFilter) {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (f.agent !== undefined) {
      where.push("a.agent = ?");
      args.push(f.agent);
    }
    if (f.thread !== undefined) {
      where.push("m.thread = ?");
      args.push(f.thread);
    }
    if (f.decisions?.length) {
      where.push(`a.decision IN (${f.decisions.map(() => "?").join(",")})`);
      args.push(...f.decisions);
    }
    if (f.rule !== undefined) {
      // A rule by its name matches every arity: "no_heldout" or "tainted_thread/1".
      where.push("(a.rule = ? OR a.rule LIKE ? ESCAPE '\\')");
      args.push(f.rule, `${literal(f.rule)}/%`);
    }
    if (f.layer !== undefined) {
      where.push("a.layer = ?");
      args.push(f.layer);
    }
    if (f.before !== undefined) {
      where.push("a.seq < ?");
      args.push(f.before);
    }
    const sql = `${SELECT}${where.length ? ` WHERE ${where.join(" AND ")}` : ""}
      ORDER BY a.seq DESC LIMIT ?`;
    const rows = (this.db.prepare(sql).all(...args, f.limit + 1) as Row[]).map(
      toRow,
    );
    if (rows.length <= f.limit) return { rows };
    rows.pop();
    return { rows, next: rows[rows.length - 1]?.id ?? 0 };
  }

  gateDecision(id: number): GateDecisionRow | null {
    const row = this.db.prepare(`${SELECT} WHERE a.seq = ?`).get(id) as
      | Row
      | undefined;
    return row ? toRow(row) : null;
  }

  gateRulesFiles(hash: string): Record<string, string> | null {
    const row = this.db
      .prepare("SELECT files_json FROM rules_versions WHERE hash = ?")
      .get(hash) as { files_json: string } | undefined;
    return row ? (JSON.parse(row.files_json) as Record<string, string>) : null;
  }

  gateChanged(rule: string, since: string) {
    const rows = this.db
      .prepare(
        `SELECT agent, decision, COUNT(*) AS n FROM audit
         WHERE created_at >= ? AND layer IN ('team', 'agent')
           AND (rule = ? OR rule LIKE ? ESCAPE '\\' OR rule LIKE ? ESCAPE '\\')
         GROUP BY agent, decision`,
      )
      .all(since, rule, `%:${literal(rule)}`, `%:${literal(rule)}[%`) as {
      agent: string;
      decision: GateDecision;
      n: number;
    }[];
    const out: Record<string, Partial<Record<GateDecision, number>>> = {};
    for (const { agent, decision, n } of rows) {
      out[agent] = { ...out[agent], [decision]: n };
    }
    return out;
  }
}
