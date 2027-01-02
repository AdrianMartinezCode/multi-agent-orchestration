// What lists of skills and of their versions show, without any text
// (docs/plan/skill-store/s1-store.md, "Domain").

import type { Skill } from "./skill.ts";
import type { SkillScope } from "./skill-scope.ts";
import type { SkillTag } from "./skill-tag.ts";
import type { SkillAuthor, SkillVersion } from "./skill-version.ts";

/** Who wrote a skill's latest version or made its latest decision, and when. */
export type SkillChange = {
  readonly by: SkillAuthor;
  readonly at: string;
};

export type SkillSummary = {
  readonly skill: Skill;
  /** That of the published version; null while nothing is published. */
  readonly description: string | null;
  /** How many drafts wait. */
  readonly drafts: number;
};

export type SkillFileSummary = {
  readonly path: string;
  readonly sha256: string;
  /** Of the text in UTF-8. */
  readonly bytes: number;
};

export type SkillVersionSummary = Omit<SkillVersion, "files"> & {
  /** Sorted by path. */
  readonly files: readonly SkillFileSummary[];
};

/** Every part left out allows all. */
export type SkillFilter = {
  readonly scope?: SkillScope;
  readonly tag?: SkillTag;
  readonly status?: Skill["status"];
  /** Only skills with a draft that waits. */
  readonly drafts?: boolean;
};
