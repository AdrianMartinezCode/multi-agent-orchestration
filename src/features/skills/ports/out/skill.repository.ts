import type { Skill } from "../../domain/model/skill.ts";
import type { PublishedSkillVersion } from "../../domain/model/skill-catalogue.ts";
import type {
  SkillChange,
  SkillFilter,
  SkillSummary,
  SkillVersionSummary,
} from "../../domain/model/skill-summary.ts";
import type {
  SkillDecision,
  SkillVersion,
} from "../../domain/model/skill-version.ts";

/**
 * Skills, every version of each and the decisions about them; nothing of them
 * is ever deleted, and no version or decision changes. Each write is one whole
 * step: it stores all or nothing, and one that commits raises `revision()` by 1.
 * A write over a stored skill takes it as read and as it should be, and throws
 * `SkillConflictError` when its `rev` is not that of `read` any more. A write
 * throws `SkillNameTakenError` when another skill of the scope, archived ones
 * included, has the name; `add` also when one of a scope that clashes with it
 * has (`scopesClash`).
 */
export interface SkillRepository {
  /** Stores a new skill, its version 1 and the decision that publishes it. */
  add(skill: Skill, first: SkillVersion, decision?: SkillDecision): void;
  /** Stores the next version, published when `decision` is given. */
  addVersion(
    read: Skill,
    next: Skill,
    version: SkillVersion,
    decision?: SkillDecision,
  ): void;
  /** Changes the skill, without a new version. */
  save(read: Skill, next: Skill, decision?: SkillDecision): void;
  get(id: string): Skill | null;
  /** Those of that name in every scope, archived ones included, by scope. */
  findByName(name: string): readonly Skill[];
  /** One version with its texts, its files sorted by path. */
  version(id: string, version: number): SkillVersion | null;
  /** Without texts, by version. */
  versions(id: string): readonly SkillVersionSummary[];
  /** By `seq`. */
  decisions(id: string): readonly SkillDecision[];
  /** By name and scope, without texts. */
  list(filter?: SkillFilter): readonly SkillSummary[];
  /**
   * Of every skill by id: the later of its latest version and its latest
   * decision; the decision at the same time.
   */
  lastChanges(): ReadonlyMap<string, SkillChange>;
  /**
   * Every version that was ever published, once each, without texts, by name,
   * scope and version. Archived skills included.
   */
  published(): readonly PublishedSkillVersion[];
  /** 0 for an empty store. */
  revision(): number;
}
