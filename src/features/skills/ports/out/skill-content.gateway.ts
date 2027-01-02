// What the content of a skill's files says: its hashes and the frontmatter of
// `SKILL.md`. Hashing and YAML are not domain work
// (docs/plan/skill-store/s1-store.md, "Domain").

import type { CheckedSkill } from "../../domain/model/skill-check-problem.ts";
import type { SkillSetItem } from "../../domain/model/skill-set.ts";
import type { SkillFile } from "../../domain/model/skill-version.ts";

export type SkillContentFile = SkillFile & {
  /** The SHA-256 (hex) of the UTF-8 text. */
  readonly sha256: string;
  /** The size of the UTF-8 text. */
  readonly bytes: number;
};

export type SkillContent = {
  /** Sorted by path, in code unit order. */
  readonly files: readonly SkillContentFile[];
  /** docs/plan/skill-store/epics.md, "Content hash". */
  readonly contentHash: string;
  /** `SKILL.md`'s, trimmed; "" when it gives none. */
  readonly description: string;
  /** In the form `checkSkill` takes. */
  readonly frontmatter: CheckedSkill["frontmatter"];
};

export interface SkillContentGateway {
  /** Never throws on bad files: `checkSkill` says what is wrong with them. */
  read(files: readonly SkillFile[]): SkillContent;
  /** docs/plan/skill-store/epics.md, "Content hash": the hash of a set. */
  setHash(items: readonly SkillSetItem[]): string;
}
