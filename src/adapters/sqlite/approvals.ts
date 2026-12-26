// Approvals (ADR 0037): an `ask` decision becomes a pending request; the
// human approves (a one-shot grant) or rejects it.
import { randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import type { AgentId } from "../../core/domain/types.ts";
import type {
  Approval,
  ApprovalRequest,
  ApprovalStatus,
  ApprovalStore,
} from "../../ports/store/approval.ts";
import type { Caller } from "../../ports/store/task.ts";
import { now } from "./rows.ts";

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
  decided_by: Caller | "cancel" | null;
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
  // Decided before v12: only the human could.
  ...(r.status !== "pending" && { decidedBy: r.decided_by ?? "human" }),
});

export class SqliteApprovals implements ApprovalStore {
  constructor(private readonly db: Database.Database) {}

  request(req: ApprovalRequest): { approval: Approval; created: boolean } {
    return this.db
      .transaction(() => {
        const existing = this.one(
          `SELECT * FROM approvals WHERE agent = ? AND key = ? AND thread = ?
             AND status = 'pending'`,
          req.agent,
          req.key,
          req.thread,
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
      })
      .immediate();
  }

  decide(
    id: string,
    approve: boolean,
    reason?: string,
    by: Caller = "human",
  ): Approval {
    const res = this.db
      .prepare(
        `UPDATE approvals SET status = ?, reason = ?, decided_at = ?, decided_by = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(approve ? "approved" : "rejected", reason ?? null, now(), by, id);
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

  dismissThread(thread: string, why: string): Approval[] {
    // Every SET reads the row as it was, so `status` is the old one.
    return (
      this.db
        .prepare(
          `UPDATE approvals SET
             reason = CASE status WHEN 'pending' THEN 'dismissed: '
                      ELSE 'dismissed after approval: ' END || ?,
             decided_by = CASE status WHEN 'pending' THEN 'cancel' ELSE decided_by END,
             decided_at = CASE status WHEN 'pending' THEN ? ELSE decided_at END,
             status = 'rejected'
           WHERE thread = ? AND status IN ('pending', 'approved')
           RETURNING *`,
        )
        .all(why, now(), thread) as Row[]
    ).map(toApproval);
  }

  open(): Approval[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM approvals WHERE status IN ('pending', 'approved') ORDER BY created_at, rowid",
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
