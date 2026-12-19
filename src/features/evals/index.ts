// Evals (ADR 0162) as a feature module (ADR 0128).
import { defineFeature } from "../adapter-types.ts";
import { EVALS_MIGRATION } from "./adapters/migration.ts";
import { EVAL_PROFILE, EVAL_PROFILE_TEAM } from "./app/field.ts";

export const evals = defineFeature({
  id: "evals",
  frontmatter: [EVAL_PROFILE],
  teamFrontmatter: [EVAL_PROFILE_TEAM],
  migrations: [EVALS_MIGRATION],
});
