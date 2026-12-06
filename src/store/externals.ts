// Named outside callers `external:<name>` with lasting tokens (ADR 0066).
import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { newToken } from "../token.ts";
import { now } from "./rows.ts";

export type External = {
  name: string;
  createdAt: string;
  lastSeenAt?: string;
};

export interface ExternalStore {
  /** Creates the caller and returns its token, which is never shown again. Throws if the name is taken or invalid. */
  add(name: string): { external: External; token: string };
  list(): External[];
  /** Whether a caller was removed. */
  remove(name: string): boolean;
  /** The caller a token belongs to, marking it seen; null for an unknown token. */
  byToken(token: string | undefined): External | null;
}

const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;

export const isExternalName = (name: string) => NAME.test(name);

const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

type Row = {
  name: string;
  created_at: string;
  last_seen_at: string | null;
};

const toExternal = (r: Row): External => ({
  name: r.name,
  createdAt: r.created_at,
  ...(r.last_seen_at !== null && { lastSeenAt: r.last_seen_at }),
});

export class SqliteExternals implements ExternalStore {
  constructor(private readonly db: Database.Database) {}

  add(name: string): { external: External; token: string } {
    if (!isExternalName(name)) {
      throw new Error(
        `bad name '${name}': lowercase letters, digits and -, up to 32`,
      );
    }
    const token = newToken();
    try {
      this.db
        .prepare(
          "INSERT INTO externals (name, token_hash, created_at) VALUES (?, ?, ?)",
        )
        .run(name, hash(token), now());
    } catch (e) {
      if (String(e).includes("UNIQUE")) {
        throw new Error(`external:${name} exists; remove it first`);
      }
      throw e;
    }
    const row = this.db
      .prepare("SELECT * FROM externals WHERE name = ?")
      .get(name) as Row;
    return { external: toExternal(row), token };
  }

  list(): External[] {
    return (
      this.db.prepare("SELECT * FROM externals ORDER BY name").all() as Row[]
    ).map(toExternal);
  }

  remove(name: string): boolean {
    return (
      this.db.prepare("DELETE FROM externals WHERE name = ?").run(name)
        .changes > 0
    );
  }

  byToken(token: string | undefined): External | null {
    if (!token) return null;
    // A lookup by hash: comparing digests leaks nothing useful about the token.
    const row = this.db
      .prepare("SELECT * FROM externals WHERE token_hash = ?")
      .get(hash(token)) as Row | undefined;
    if (!row) return null;
    const seen = now();
    this.db
      .prepare("UPDATE externals SET last_seen_at = ? WHERE name = ?")
      .run(seen, row.name);
    return toExternal({ ...row, last_seen_at: seen });
  }
}
