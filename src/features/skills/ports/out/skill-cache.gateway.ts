// The folders on disk that Claude loads stored skills from
// (docs/plan/skill-store/s2-loading.md, "The cache on disk").

import type { ResolvedSkill } from "../../domain/model/skill-catalogue.ts";
import type { SkillSet } from "../../domain/model/skill-set.ts";
import type { SkillFile } from "../../domain/model/skill-version.ts";

export interface SkillCacheGateway {
  /**
   * The plugin folders of the set, holding exactly its files. `load` is called
   * only when files must be written. Throws SkillRefusedError for a name or a
   * path that would leave the cache.
   */
  ensure(
    set: SkillSet,
    load: (skill: ResolvedSkill) => readonly SkillFile[],
  ): Promise<readonly string[]>;
  /**
   * Deletes the sets that are not in `keep` and were not used for
   * `olderThanMs`, and old temporary folders. Gives the number of sets deleted.
   */
  sweep(keep: ReadonlySet<string>, olderThanMs: number): Promise<number>;
}
