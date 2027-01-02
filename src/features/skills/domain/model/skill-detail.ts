// What a read of the store gives, with the agents that list each skill
// (docs/plan/skill-store/s1-store.md, "Use cases").

import type { Skill } from "./skill.ts";
import type {
  SkillChange,
  SkillSummary,
  SkillVersionSummary,
} from "./skill-summary.ts";
import type { SkillDecision, SkillVersion } from "./skill-version.ts";

export type SkillDetail = {
  readonly skill: Skill;
  /** The one asked for, with its texts. */
  readonly version: SkillVersion;
  /** All of them, without texts. */
  readonly versions: readonly SkillVersionSummary[];
  /** The numbers of those with no decision. */
  readonly drafts: readonly number[];
  readonly decisions: readonly SkillDecision[];
  /** Ids of the agents that list the skill. */
  readonly usedBy: readonly string[];
};

export type SkillListing = SkillSummary & {
  readonly usedBy: readonly string[];
  readonly changed: SkillChange;
};
