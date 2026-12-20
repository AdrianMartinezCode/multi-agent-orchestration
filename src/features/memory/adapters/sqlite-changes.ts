// Changes outside sessions proposed to agents' notes (ADR 0169): one row each,
// decided once by the human.
import { randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import { now } from "../../../adapters/sqlite/rows.ts";
import type {
  ChangeOp,
  ChangeStatus,
  MemoryChange,
  MemoryChangeStore,
  NewMemoryChange,
} from "../ports/changes.ts";

type ChangeRow = {
  id: string;
  agent: string;
  scope: "role" | "project";
  project_key: string | null;
  topic: string;
  note_id: string;
  op: ChangeOp;
  old_text: string;
  new_text: string | null;
  proposed_by: string;
  proposed_at: string;
  status: ChangeStatus;
  decided_by: string | null;
  decided_at: string | null;
  reason: string | null;
};

const toChange = (r: ChangeRow): MemoryChange => ({
  id: r.id,
  agent: r.agent,
  scope: r.scope,
  projectKey: r.project_key,
  topic: r.topic,
  noteId: r.note_id,
  op: r.op,
  oldText: r.old_text,
  newText: r.new_text,
  proposedBy: r.proposed_by,
  proposedAt: r.proposed_at,
  status: r.status,
  decidedBy: r.decided_by,
  decidedAt: r.decided_at,
  reason: r.reason,
});

export const newChangeId = () => `mc_${randomBytes(4).toString("hex")}`;

export class SqliteMemoryChanges implements MemoryChangeStore {
  constructor(private readonly db: Database.Database) {}

  propose(c: NewMemoryChange): MemoryChange {
    const id = newChangeId();
    const at = now();
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE memory_changes SET status = 'replaced', decided_by = ?, decided_at = ?
           WHERE agent = ? AND note_id = ? AND status = 'pending'`,
        )
        .run(c.proposedBy, at, c.agent, c.noteId);
      this.db
        .prepare(
          `INSERT INTO memory_changes (id, agent, scope, project_key, topic, note_id, op,
             old_text, new_text, proposed_by, proposed_at, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
        )
        .run(
          id,
          c.agent,
          c.scope,
          c.projectKey,
          c.topic,
          c.noteId,
          c.op,
          c.oldText,
          c.newText,
          c.proposedBy,
          at,
        );
    })();
    return this.must(id);
  }

  get(id: string): MemoryChange | null {
    const row = this.db
      .prepare("SELECT * FROM memory_changes WHERE id = ?")
      .get(id) as ChangeRow | undefined;
    return row ? toChange(row) : null;
  }

  pending(agent?: string): MemoryChange[] {
    return this.query(
      "status = 'pending'",
      agent,
      "proposed_at ASC, rowid ASC",
    );
  }

  all(agent?: string): MemoryChange[] {
    return this.query(null, agent, "proposed_at DESC, rowid DESC");
  }

  decide(
    id: string,
    status: Exclude<ChangeStatus, "pending">,
    by: string,
    reason?: string,
  ): MemoryChange {
    this.db
      .prepare(
        "UPDATE memory_changes SET status = ?, decided_by = ?, decided_at = ?, reason = ? WHERE id = ?",
      )
      .run(status, by, now(), reason ?? null, id);
    return this.must(id);
  }

  private query(
    where: string | null,
    agent: string | undefined,
    order: string,
  ): MemoryChange[] {
    const clauses = [where, agent === undefined ? null : "agent = ?"].filter(
      Boolean,
    );
    const sql = `SELECT * FROM memory_changes${
      clauses.length ? ` WHERE ${clauses.join(" AND ")}` : ""
    } ORDER BY ${order}`;
    const rows = this.db
      .prepare(sql)
      .all(...(agent === undefined ? [] : [agent])) as ChangeRow[];
    return rows.map(toChange);
  }

  private must(id: string): MemoryChange {
    const c = this.get(id);
    if (!c) throw new Error(`no memory change ${id}`);
    return c;
  }
}
