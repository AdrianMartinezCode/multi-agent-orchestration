import type {
  SeedSkillReader,
  SeedSkills,
} from "../../../src/features/skills/ports/out/seed-skill.reader.ts";

/** The seed a test gives. Change `seed` to stand for edited files. */
export class FixedSeedSkillReader implements SeedSkillReader {
  constructor(public seed: Partial<SeedSkills> = {}) {}

  all(): SeedSkills {
    return { skills: [], tags: new Map(), problems: [], ...this.seed };
  }
}
