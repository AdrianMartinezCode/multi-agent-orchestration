// Named outside callers `external:<name>` with lasting tokens (ADR 0066).
import { createHash, randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import type { External, ExternalStore } from "../../ports/store/external.ts";
import { now } from "./rows.ts";

const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;

export const isExternalName = (name: string) => NAME.test(name);

const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

type Row = {
  name: string;
  created_at: string;
  last_seen_at: string | null;
  can_approve: number;
  trust_answers: number;
};

const toExternal = (r: Row): External => ({
  name: r.name,
  createdAt: r.created_at,
  canApprove: r.can_approve === 1,
  trustsAnswers: r.trust_answers === 1,
  ...(r.last_seen_at !== null && { lastSeenAt: r.last_seen_at }),
});

export class SqliteExternals implements ExternalStore {
  constructor(private readonly db: Database.Database) {}

  add(
    name: string,
    opts: { canApprove?: boolean } = {},
  ): { external: External; token: string } {
    if (!isExternalName(name)) {
      throw new Error(
        `bad name '${name}': lowercase letters, digits and -, up to 32`,
      );
    }
    const token = randomBytes(32).toString("base64url");
    try {
      this.db
        .prepare(
          "INSERT INTO externals (name, token_hash, created_at, can_approve) VALUES (?, ?, ?, ?)",
        )
        .run(name, hash(token), now(), opts.canApprove ? 1 : 0);
    } catch (e) {
      if (String(e).includes("UNIQUE")) {
        throw new Error(`external:${name} exists; remove it first`);
      }
      throw e;
    }
    return { external: this.get(name) as External, token };
  }

  get(name: string): External | null {
    const row = this.db
      .prepare("SELECT * FROM externals WHERE name = ?")
      .get(name) as Row | undefined;
    return row ? toExternal(row) : null;
  }

  setCanApprove(name: string, on: boolean): boolean {
    return (
      this.db
        .prepare("UPDATE externals SET can_approve = ? WHERE name = ?")
        .run(on ? 1 : 0, name).changes > 0
    );
  }

  setTrustAnswers(name: string, on: boolean): boolean {
    return (
      this.db
        .prepare("UPDATE externals SET trust_answers = ? WHERE name = ?")
        .run(on ? 1 : 0, name).changes > 0
    );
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
