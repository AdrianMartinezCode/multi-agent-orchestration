import { createHash } from "node:crypto";
import { SkillConflictError } from "../../../src/features/skills/domain/errors/skill-conflict.error.ts";
import { SkillNameTakenError } from "../../../src/features/skills/domain/errors/skill-name-taken.error.ts";
import type { Skill } from "../../../src/features/skills/domain/model/skill.ts";
import type { PublishedSkillVersion } from "../../../src/features/skills/domain/model/skill-catalogue.ts";
import { scopesClash } from "../../../src/features/skills/domain/model/skill-scope.ts";
import type {
  SkillChange,
  SkillFilter,
  SkillSummary,
  SkillVersionSummary,
} from "../../../src/features/skills/domain/model/skill-summary.ts";
import {
  isDraft,
  type SkillDecision,
  type SkillVersion,
} from "../../../src/features/skills/domain/model/skill-version.ts";
import type { SkillRepository } from "../../../src/features/skills/ports/out/skill.repository.ts";

type Row = {
  skill: Skill;
  versions: SkillVersion[];
  decisions: SkillDecision[];
};

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const inOrder = (a: Skill, b: Skill) =>
  compare(a.name, b.name) || compare(a.scope, b.scope);

const stored = (version: SkillVersion): SkillVersion =>
  structuredClone({
    ...version,
    files: [...version.files].sort((a, b) => compare(a.path, b.path)),
  });

const summary = ({ files, ...rest }: SkillVersion): SkillVersionSummary => ({
  ...rest,
  files: files.map(({ path, text }) => ({
    path,
    sha256: createHash("sha256").update(text, "utf8").digest("hex"),
    bytes: Buffer.byteLength(text, "utf8"),
  })),
});

export class InMemorySkillRepository implements SkillRepository {
  private readonly rows = new Map<string, Row>();
  private writes = 0;

  add(skill: Skill, first: SkillVersion, decision?: SkillDecision): void {
    if (this.rows.has(skill.id)) throw new Error(`skill ${skill.id} exists`);
    this.checkName(skill);
    this.checkScopes(skill);
    this.rows.set(skill.id, {
      skill: structuredClone(skill),
      versions: [stored(first)],
      decisions: decision ? [structuredClone(decision)] : [],
    });
    this.writes++;
  }

  addVersion(
    read: Skill,
    next: Skill,
    version: SkillVersion,
    decision?: SkillDecision,
  ): void {
    const row = this.asRead(read);
    this.checkName(next);
    if (row.versions.some((v) => v.version === version.version)) {
      throw new Error(`version ${version.version} of ${read.id} exists`);
    }
    row.skill = structuredClone(next);
    row.versions.push(stored(version));
    if (decision) row.decisions.push(structuredClone(decision));
    this.writes++;
  }

  save(read: Skill, next: Skill, decision?: SkillDecision): void {
    const row = this.asRead(read);
    this.checkName(next);
    row.skill = structuredClone(next);
    if (decision) row.decisions.push(structuredClone(decision));
    this.writes++;
  }

  get(id: string): Skill | null {
    return structuredClone(this.rows.get(id)?.skill ?? null);
  }

  findByName(name: string): Skill[] {
    return structuredClone(this.heads().filter((s) => s.name === name));
  }

  version(id: string, version: number): SkillVersion | null {
    const found = this.rows
      .get(id)
      ?.versions.find((v) => v.version === version);
    return structuredClone(found ?? null);
  }

  versions(id: string): SkillVersionSummary[] {
    return [...(this.rows.get(id)?.versions ?? [])]
      .sort((a, b) => a.version - b.version)
      .map((v) => structuredClone(summary(v)));
  }

  decisions(id: string): SkillDecision[] {
    return structuredClone(
      [...(this.rows.get(id)?.decisions ?? [])].sort((a, b) => a.seq - b.seq),
    );
  }

  list({ scope, tag, status, drafts }: SkillFilter = {}): SkillSummary[] {
    return this.heads()
      .filter((s) => !scope || s.scope === scope)
      .filter((s) => !tag || s.tags.includes(tag))
      .filter((s) => !status || s.status === status)
      .map((skill) => {
        const row = this.rows.get(skill.id) as Row;
        const published = row.versions.find(
          (v) => v.version === skill.publishedVersion,
        );
        return {
          skill: structuredClone(skill),
          description: published?.description ?? null,
          drafts: row.versions.filter((v) => isDraft(v.version, row.decisions))
            .length,
        };
      })
      .filter((s) => !drafts || s.drafts > 0);
  }

  lastChanges(): Map<string, SkillChange> {
    return new Map(
      [...this.rows.values()].map(({ skill, versions, decisions }) => {
        const latest = versions.find(
          (v) => v.version === skill.latestVersion,
        ) as SkillVersion;
        const decided = [...decisions].sort((a, b) => a.seq - b.seq).at(-1);
        const { by, at } =
          decided && decided.at >= latest.at ? decided : latest;
        return [skill.id, structuredClone({ by, at })];
      }),
    );
  }

  published(): PublishedSkillVersion[] {
    return this.heads().flatMap((skill) => {
      const { versions, decisions } = this.rows.get(skill.id) as Row;
      const ever = new Set(
        decisions.filter((d) => d.kind === "published").map((d) => d.version),
      );
      return versions
        .filter((v) => ever.has(v.version))
        .sort((a, b) => a.version - b.version)
        .map(({ version, description, contentHash }) => ({
          skillId: skill.id,
          name: skill.name,
          scope: skill.scope,
          status: skill.status,
          publishedVersion: skill.publishedVersion,
          version,
          description,
          contentHash,
        }));
    });
  }

  revision(): number {
    return this.writes;
  }

  private heads(): Skill[] {
    return [...this.rows.values()].map((r) => r.skill).sort(inOrder);
  }

  private asRead(read: Skill): Row {
    const row = this.rows.get(read.id);
    if (row?.skill.rev !== read.rev) throw new SkillConflictError(read.name);
    return row;
  }

  private checkName({ id, name, scope }: Skill): void {
    const taken = this.heads().some(
      (s) => s.id !== id && s.name === name && s.scope === scope,
    );
    if (taken) throw new SkillNameTakenError(name, scope);
  }

  private checkScopes({ name, scope }: Skill): void {
    const holder = this.heads().find(
      (s) => s.name === name && scopesClash(scope, s.scope),
    );
    if (holder) {
      const archived = holder.status === "archived";
      throw new SkillNameTakenError(name, holder.scope, archived);
    }
  }
}
