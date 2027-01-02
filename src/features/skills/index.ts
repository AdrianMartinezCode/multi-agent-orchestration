// The skill store in the feature registry (ADR 0224,
// docs/plan/skill-store/s1-store.md): its tables, its store, the sync of the
// seed at the server's start, and the slots of its commands and routes. No
// agent loads a skill from the store yet.
import { defineFeature } from "../adapter-types.ts";
import { SKILLS_CLI } from "./adapters/in/cli/skills.commands.ts";
import { skillRoutes } from "./adapters/in/http/skill.routes.ts";
import { syncSeedSkillsAtStart } from "./adapters/in/server/sync-seed-skills.ts";
import { SKILLS_MIGRATION } from "./adapters/out/sqlite/migration.ts";
import { SqliteSkillRepository } from "./adapters/out/sqlite/sqlite-skill.repository.ts";
import type { SkillRepository } from "./ports/out/skill.repository.ts";

declare module "../types.ts" {
  interface FeatureRepositories {
    skills: SkillRepository;
  }
}

export const skills = defineFeature({
  id: "skills",
  migrations: [SKILLS_MIGRATION],
  stores: (db) => ({ skills: new SqliteSkillRepository(db) }),
  cli: SKILLS_CLI,
  routes: skillRoutes,
  onStart: ({ features }) => {
    syncSeedSkillsAtStart(features.skills.syncSeed);
  },
});
