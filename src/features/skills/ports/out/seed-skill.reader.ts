// The skills the definitions folder holds, which a start puts in the store
// (docs/plan/skill-store/s1-store.md, "Seed").

import type { SkillTag } from "../../domain/model/skill-tag.ts";
import type { SkillFile } from "../../domain/model/skill-version.ts";
import type { SkillFolderProblem } from "./skill-folder.gateway.ts";

export type SeedSkill = {
  /** Its folder's name. */
  readonly name: string;
  readonly files: readonly SkillFile[];
};

export type SeedSkills = {
  /** Each name once, sorted. A broken one is not here. */
  readonly skills: readonly SeedSkill[];
  /** Of `skills/tags.json`, by skill name. */
  readonly tags: ReadonlyMap<string, readonly SkillTag[]>;
  /** `at` is a path below the definitions folder, or the name two copies share. */
  readonly problems: readonly SkillFolderProblem[];
};

export interface SeedSkillReader {
  all(): SeedSkills;
}
