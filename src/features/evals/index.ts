// Evals (ADR 0162) as a feature module (ADR 0128).
import { defineFeature } from "../adapter-types.ts";
import { EVALS_MIGRATION } from "./adapters/migration.ts";

export const evals = defineFeature({
  id: "evals",
  migrations: [EVALS_MIGRATION],
});
