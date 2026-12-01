// Approvals (ADR 0037): an `ask` decision becomes a pending request; the
// human approves (a one-shot grant) or rejects it.
import { randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import type { AgentId } from "../types.ts";
import { now } from "./rows.ts";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "used";

export type Approval = {
  /** Short id the human types: `pnpm cli approve <id>`. */
  id: string;
  agent: AgentId;
  thread: string;
  /** The message whose turn asked. */
  messageId: string;
  /** As in the audit table: `send_message`, `tool:Bash`, ... */
  action: string;
  args: Record<string, unknown>;
  /** Matches a retry of the same action (ADR 0037). */
  key: string;
  /** The rule that asked. */
  rule: string;
  status: ApprovalStatus;
  reason?: string;
  createdAt: string;
  decidedAt?: string;
};

export type ApprovalRequest = Pick<
  Approval,
  "agent" | "thread" | "messageId" | "action" | "args" | "key" | "rule"
>;

export interface ApprovalStore {
  /** The pending request for the same agent and key, or a new one. */
  request(req: ApprovalRequest): { approval: Approval; created: boolean };
  /** pending → approved or rejected. Throws when not pending. */
  decide(id: string, approve: boolean, reason?: string): Approval;
  get(id: string): Approval | null;
  pending(): Approval[];
  /** An approved, unused grant for the agent and key. */
  grantFor(agent: AgentId, key: string): Approval | null;
  /** approved → used. False when the grant was already used. */
  use(id: string): boolean;
}

type Row = {
  id: string;
  agent: string;
  thread: string;
  message_id: string;
  action: string;
  args_json: string;
  key: string;
  rule: string;
  status: ApprovalStatus;
  reason: string | null;
  created_at: string;
  decided_at: string | null;
};

const toApproval = (r: Row): Approval => ({
  id: r.id,
  agent: r.agent,
  thread: r.thread,
  messageId: r.message_id,
  action: r.action,
  args: JSON.parse(r.args_json),
  key: r.key,
  rule: r.rule,
  status: r.status,
  ...(r.reason !== null && { reason: r.reason }),
  createdAt: r.created_at,
  ...(r.decided_at !== null && { decidedAt: r.decided_at }),
});

export class SqliteApprovals implements ApprovalStore {
  constructor(private readonly db: Database.Database) {}

  request(req: ApprovalRequest): { approval: Approval; created: boolean } {
    return this.db.transaction(() => {
      const existing = this.one(
        "SELECT * FROM approvals WHERE agent = ? AND key = ? AND status = 'pending'",
        req.agent,
        req.key,
      );
      if (existing) return { approval: existing, created: false };
      const id = randomBytes(4).toString("hex");
      this.db
        .prepare(
          `INSERT INTO approvals (id, agent, thread, message_id, action, args_json, key, rule,
                                  status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
        )
        .run(
          id,
          req.agent,
          req.thread,
          req.messageId,
          req.action,
          JSON.stringify(req.args),
          req.key,
          req.rule,
          now(),
        );
      return { approval: this.get(id) as Approval, created: true };
    })();
  }

  decide(id: string, approve: boolean, reason?: string): Approval {
    const res = this.db
      .prepare(
        `UPDATE approvals SET status = ?, reason = ?, decided_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(approve ? "approved" : "rejected", reason ?? null, now(), id);
    if (res.changes === 0) {
      const current = this.get(id);
      throw new Error(
        current
          ? `approval ${id} is ${current.status}, not pending`
          : `no approval ${id}`,
      );
    }
    return this.get(id) as Approval;
  }

  get(id: string): Approval | null {
    return this.one("SELECT * FROM approvals WHERE id = ?", id);
  }

  pending(): Approval[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM approvals WHERE status = 'pending' ORDER BY created_at, rowid",
        )
        .all() as Row[]
    ).map(toApproval);
  }

  grantFor(agent: AgentId, key: string): Approval | null {
    return this.one(
      `SELECT * FROM approvals WHERE agent = ? AND key = ? AND status = 'approved'
       ORDER BY decided_at LIMIT 1`,
      agent,
      key,
    );
  }

  use(id: string): boolean {
    return (
      this.db
        .prepare(
          "UPDATE approvals SET status = 'used' WHERE id = ? AND status = 'approved'",
        )
        .run(id).changes === 1
    );
  }

  private one(sql: string, ...params: unknown[]): Approval | null {
    const row = this.db.prepare(sql).get(...params) as Row | undefined;
    return row ? toApproval(row) : null;
  }
}
