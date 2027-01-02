// Skills in SQLite: one row per skill, one per version and one per decision,
// and each text once, under its SHA-256. Only the skill row is ever updated.
import type Database from "better-sqlite3";
import { SkillConflictError } from "../../../domain/errors/skill-conflict.error.ts";
import { SkillNameTakenError } from "../../../domain/errors/skill-name-taken.error.ts";
import type { Skill } from "../../../domain/model/skill.ts";
import type { PublishedSkillVersion } from "../../../domain/model/skill-catalogue.ts";
import {
  type SkillScope,
  scopesClash,
} from "../../../domain/model/skill-scope.ts";
import type {
  SkillChange,
  SkillFileSummary,
  SkillFilter,
  SkillSummary,
  SkillVersionSummary,
} from "../../../domain/model/skill-summary.ts";
import type { SkillTag } from "../../../domain/model/skill-tag.ts";
import type {
  SkillAuthor,
  SkillDecision,
  SkillFile,
  SkillVersion,
} from "../../../domain/model/skill-version.ts";
import type { SkillRepository } from "../../../ports/out/skill.repository.ts";
import { textSha256 } from "../json/yaml-skill-content.gateway.ts";

type SkillRow = {
  id: string;
  name: string;
  scope: SkillScope;
  tags: string;
  status: Skill["status"];
  latest_version: number;
  published_version: number | null;
  seed_hash: string | null;
  rev: number;
};

type SummaryRow = SkillRow & { description: string | null; drafts: number };

type AuthorRow = {
  by_kind: SkillAuthor["kind"];
  by_id: string;
  by_task: string | null;
};

type VersionRow = AuthorRow & {
  skill_id: string;
  version: number;
  description: string;
  files: string;
  content_hash: string;
  based_on: number | null;
  why: string;
  tainted: number;
  made_at: string;
};

type DecisionRow = AuthorRow & {
  skill_id: string;
  seq: number;
  version: number;
  kind: SkillDecision["kind"];
  made_at: string;
};

const byPath = (a: { path: string }, b: { path: string }) =>
  a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

const toSkill = (row: SkillRow): Skill => ({
  id: row.id,
  name: row.name,
  scope: row.scope,
  tags: JSON.parse(row.tags) as SkillTag[],
  status: row.status,
  latestVersion: row.latest_version,
  publishedVersion: row.published_version,
  seedHash: row.seed_hash,
  rev: row.rev,
});

const toAuthor = (row: AuthorRow): SkillAuthor => ({
  kind: row.by_kind,
  id: row.by_id,
  task: row.by_task,
});

const filesOf = (row: VersionRow) =>
  JSON.parse(row.files) as SkillFileSummary[];

/** A version without its files. */
const toHead = (row: VersionRow): Omit<SkillVersion, "files"> => ({
  skillId: row.skill_id,
  version: row.version,
  description: row.description,
  contentHash: row.content_hash,
  basedOn: row.based_on,
  by: toAuthor(row),
  why: row.why,
  tainted: row.tainted === 1,
  at: row.made_at,
});

export class SqliteSkillRepository implements SkillRepository {
  constructor(private readonly db: Database.Database) {}

  add(skill: Skill, first: SkillVersion, decision?: SkillDecision): void {
    this.write(skill, () => {
      this.db
        .prepare(
          `INSERT INTO skills (id, name, scope, tags, status, latest_version,
             published_version, seed_hash, rev)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          skill.id,
          skill.name,
          skill.scope,
          JSON.stringify(skill.tags),
          skill.status,
          skill.latestVersion,
          skill.publishedVersion,
          skill.seedHash,
          skill.rev,
        );
      // After the insert, which holds the write lock: no other writer can put
      // the name in a clashing scope between this read and the commit.
      this.refuseClash(skill);
      this.insertVersion(first);
      if (decision) this.insertDecision(decision);
    });
  }

  addVersion(
    read: Skill,
    next: Skill,
    version: SkillVersion,
    decision?: SkillDecision,
  ): void {
    this.write(next, () => {
      this.update(read, next);
      this.insertVersion(version);
      if (decision) this.insertDecision(decision);
    });
  }

  save(read: Skill, next: Skill, decision?: SkillDecision): void {
    this.write(next, () => {
      this.update(read, next);
      if (decision) this.insertDecision(decision);
    });
  }

  get(id: string): Skill | null {
    const row = this.db.prepare("SELECT * FROM skills WHERE id = ?").get(id) as
      | SkillRow
      | undefined;
    return row ? toSkill(row) : null;
  }

  findByName(name: string): Skill[] {
    const rows = this.db
      .prepare("SELECT * FROM skills WHERE name = ? ORDER BY scope")
      .all(name) as SkillRow[];
    return rows.map(toSkill);
  }

  version(id: string, version: number): SkillVersion | null {
    const row = this.db
      .prepare(
        "SELECT * FROM skill_versions WHERE skill_id = ? AND version = ?",
      )
      .get(id, version) as VersionRow | undefined;
    if (!row) return null;
    return { ...toHead(row), files: this.withTexts(filesOf(row)) };
  }

  versions(id: string): SkillVersionSummary[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM skill_versions WHERE skill_id = ? ORDER BY version",
      )
      .all(id) as VersionRow[];
    return rows.map((row) => ({ ...toHead(row), files: filesOf(row) }));
  }

  decisions(id: string): SkillDecision[] {
    const rows = this.db
      .prepare("SELECT * FROM skill_decisions WHERE skill_id = ? ORDER BY seq")
      .all(id) as DecisionRow[];
    return rows.map((row) => ({
      skillId: row.skill_id,
      seq: row.seq,
      version: row.version,
      kind: row.kind,
      by: toAuthor(row),
      at: row.made_at,
    }));
  }

  list({ scope, tag, status, drafts }: SkillFilter = {}): SkillSummary[] {
    const where: string[] = [];
    const values: string[] = [];
    if (scope) {
      where.push("scope = ?");
      values.push(scope);
    }
    if (status) {
      where.push("status = ?");
      values.push(status);
    }
    if (tag) {
      where.push("EXISTS (SELECT 1 FROM json_each(tags) WHERE value = ?)");
      values.push(tag);
    }
    if (drafts) where.push("drafts > 0");
    const rows = this.db
      .prepare(
        `SELECT * FROM (
           SELECT s.*, p.description,
             (SELECT count(*) FROM skill_versions v
              WHERE v.skill_id = s.id AND NOT EXISTS (
                SELECT 1 FROM skill_decisions d
                WHERE d.skill_id = v.skill_id AND d.version = v.version)
             ) AS drafts
           FROM skills s LEFT JOIN skill_versions p
             ON p.skill_id = s.id AND p.version = s.published_version
         )
         WHERE ${where.join(" AND ") || "1"} ORDER BY name, scope`,
      )
      .all(...values) as SummaryRow[];
    return rows.map((row) => ({
      skill: toSkill(row),
      description: row.description,
      drafts: row.drafts,
    }));
  }

  lastChanges(): Map<string, SkillChange> {
    const rows = this.db
      .prepare(
        `SELECT v.skill_id, v.by_kind, v.by_id, v.by_task, v.made_at,
           0 AS decided
         FROM skills s JOIN skill_versions v
           ON v.skill_id = s.id AND v.version = s.latest_version
         UNION ALL
         SELECT d.skill_id, d.by_kind, d.by_id, d.by_task, d.made_at, 1
         FROM skill_decisions d
         WHERE d.seq = (SELECT max(seq) FROM skill_decisions
                        WHERE skill_id = d.skill_id)
         ORDER BY made_at, decided`,
      )
      .all() as (AuthorRow & { skill_id: string; made_at: string })[];
    // The later row of a skill wins.
    return new Map(
      rows.map((row) => [row.skill_id, { by: toAuthor(row), at: row.made_at }]),
    );
  }

  published(): PublishedSkillVersion[] {
    return this.db
      .prepare(
        `SELECT s.id AS skillId, s.name, s.scope, s.status,
           s.published_version AS publishedVersion, v.version, v.description,
           v.content_hash AS contentHash
         FROM skills s JOIN skill_versions v ON v.skill_id = s.id
         WHERE EXISTS (
           SELECT 1 FROM skill_decisions d
           WHERE d.skill_id = v.skill_id AND d.version = v.version
             AND d.kind = 'published')
         ORDER BY s.name, s.scope, v.version`,
      )
      .all() as PublishedSkillVersion[];
  }

  revision(): number {
    return this.db
      .prepare("SELECT revision FROM skill_store_state WHERE id = 1")
      .pluck()
      .get() as number;
  }

  /**
   * In one transaction with the revision; the refusal of a taken name is told as
   * the domain's.
   */
  private write(skill: Skill, steps: () => void): void {
    try {
      this.db.transaction(() => {
        steps();
        this.db
          .prepare(
            "UPDATE skill_store_state SET revision = revision + 1 WHERE id = 1",
          )
          .run();
      })();
    } catch (e) {
      const { code, message } = e as { code?: string; message?: string };
      if (
        code === "SQLITE_CONSTRAINT_UNIQUE" &&
        message?.includes("skills.name")
      ) {
        throw new SkillNameTakenError(skill.name, skill.scope);
      }
      throw e;
    }
  }

  /** The unique index covers one scope; this covers those that clash. */
  private refuseClash({ name, scope }: Skill): void {
    const holder = this.findByName(name).find((s) =>
      scopesClash(scope, s.scope),
    );
    if (holder) {
      const archived = holder.status === "archived";
      throw new SkillNameTakenError(name, holder.scope, archived);
    }
  }

  /** Writes `next` over the skill, if it is still as it was read. */
  private update(read: Skill, next: Skill): void {
    const { changes } = this.db
      .prepare(
        `UPDATE skills SET name = ?, scope = ?, tags = ?, status = ?,
           latest_version = ?, published_version = ?, seed_hash = ?, rev = ?
         WHERE id = ? AND rev = ?`,
      )
      .run(
        next.name,
        next.scope,
        JSON.stringify(next.tags),
        next.status,
        next.latestVersion,
        next.publishedVersion,
        next.seedHash,
        next.rev,
        read.id,
        read.rev,
      );
    if (changes === 0) throw new SkillConflictError(read.name);
  }

  private insertVersion(version: SkillVersion): void {
    // The trigger refuses a replaced text even under OR IGNORE, so ask first.
    const addText = this.db.prepare(
      `INSERT INTO skill_texts (sha256, text)
       SELECT ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM skill_texts WHERE sha256 = ?)`,
    );
    const files = [...version.files].sort(byPath).map(({ path, text }) => {
      const hash = textSha256(text);
      addText.run(hash, text, hash);
      return { path, sha256: hash, bytes: Buffer.byteLength(text, "utf8") };
    });
    this.db
      .prepare(
        `INSERT INTO skill_versions (skill_id, version, description, files,
           content_hash, based_on, by_kind, by_id, by_task, why, tainted,
           made_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        version.skillId,
        version.version,
        version.description,
        JSON.stringify(files),
        version.contentHash,
        version.basedOn,
        version.by.kind,
        version.by.id,
        version.by.task,
        version.why,
        version.tainted ? 1 : 0,
        version.at,
      );
  }

  private insertDecision(decision: SkillDecision): void {
    this.db
      .prepare(
        `INSERT INTO skill_decisions (skill_id, seq, version, kind, by_kind,
           by_id, by_task, made_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        decision.skillId,
        decision.seq,
        decision.version,
        decision.kind,
        decision.by.kind,
        decision.by.id,
        decision.by.task,
        decision.at,
      );
  }

  private withTexts(files: readonly SkillFileSummary[]): SkillFile[] {
    const rows = this.db
      .prepare(
        `SELECT sha256, text FROM skill_texts
         WHERE sha256 IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(files.map((f) => f.sha256))) as {
      sha256: string;
      text: string;
    }[];
    const texts = new Map(rows.map((r) => [r.sha256, r.text]));
    return files.map(({ path, sha256: hash }) => {
      const text = texts.get(hash);
      if (text === undefined) throw new Error(`No text ${hash} for ${path}.`);
      return { path, text };
    });
  }
}
