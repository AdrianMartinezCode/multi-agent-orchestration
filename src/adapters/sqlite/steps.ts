import type Database from "better-sqlite3";
import type { TurnStep } from "../../core/domain/steps.ts";
import type { StepStore } from "../../ports/store/step.ts";

export class SqliteSteps implements StepStore {
  constructor(private readonly db: Database.Database) {}

  save(messageId: string, steps: TurnStep[]): void {
    const insert = this.db.prepare(
      "INSERT INTO turn_steps (message_id, seq, kind, data_json) VALUES (?, ?, ?, ?)",
    );
    steps.forEach((step, seq) => {
      const { kind, ...data } = step;
      insert.run(messageId, seq, kind, JSON.stringify(data));
    });
  }

  forMessage(messageId: string): TurnStep[] {
    const rows = this.db
      .prepare(
        "SELECT kind, data_json FROM turn_steps WHERE message_id = ? ORDER BY seq",
      )
      .all(messageId) as { kind: TurnStep["kind"]; data_json: string }[];
    return rows.map((r) => ({ kind: r.kind, ...JSON.parse(r.data_json) }));
  }
}
