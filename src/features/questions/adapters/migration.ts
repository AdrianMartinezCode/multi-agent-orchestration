import type { Migration } from "../../adapter-types.ts";

/** A relayed answer waits on its question until the human confirms it (version 18, ADR 0144). */
const COLUMNS = [
  ["proposed_json", "TEXT"],
  ["proposed_by", "TEXT"],
  ["proposed_at", "TEXT"],
] as const;

/** Idempotent: it may run on a fresh file right after the core schema. */
export const QUESTIONS_MIGRATION: Migration = {
  version: 18,
  up: (db) => {
    const have = db.pragma("table_info(questions)") as { name: string }[];
    for (const [column, type] of COLUMNS) {
      if (!have.some((c) => c.name === column)) {
        db.exec(`ALTER TABLE questions ADD COLUMN ${column} ${type}`);
      }
    }
  },
};
