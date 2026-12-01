import type Database from "better-sqlite3";

/** When each schedule last fired (ADR 0038), so a restart does not fire twice. */
export interface ScheduleStore {
  lastFired(name: string): string | null;
  setFired(name: string, at: string): void;
}

export class SqliteSchedules implements ScheduleStore {
  constructor(private readonly db: Database.Database) {}

  lastFired(name: string): string | null {
    const row = this.db
      .prepare("SELECT last_fired_at FROM schedules WHERE name = ?")
      .get(name) as { last_fired_at: string } | undefined;
    return row?.last_fired_at ?? null;
  }

  setFired(name: string, at: string): void {
    this.db
      .prepare(
        `INSERT INTO schedules (name, last_fired_at) VALUES (?, ?)
         ON CONFLICT (name) DO UPDATE SET last_fired_at = excluded.last_fired_at`,
      )
      .run(name, at);
  }
}
