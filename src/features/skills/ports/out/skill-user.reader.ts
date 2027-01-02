import type { Skill } from "../../domain/model/skill.ts";

export type SkillKey = Pick<Skill, "id" | "name" | "scope">;

/**
 * Which agents list a skill (docs/plan/skill-store/epics.md, "Resolving a
 * name"). An agent whose definition does not load is not counted: `unloadable`
 * names those.
 */
export interface SkillUserReader {
  /** Agent ids, sorted. */
  usersOf(skill: SkillKey): readonly string[];
  /** The same by skill id, one entry per skill given; reads the agents once. */
  usersOfEach(
    skills: readonly SkillKey[],
  ): ReadonlyMap<string, readonly string[]>;
  /** Ids of the agents whose definition does not load, sorted. */
  unloadable(): readonly string[];
}
