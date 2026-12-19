// Evals (ADR 0162) as a feature module (ADR 0128).
import { defineFeature } from "../adapter-types.ts";
import { EVALS_CLI } from "./adapters/cli.ts";
import { GET_EVAL_ITEM } from "./adapters/item-tool.ts";
import { EVALS_EXTERNAL } from "./adapters/mcp.ts";
import { EVALS_MIGRATION, EVALS_MIGRATION_V21 } from "./adapters/migration.ts";
import { interruptDeadRuns } from "./adapters/recover.ts";
import { evalsRoutes } from "./adapters/route.ts";
import { SqliteEvals } from "./adapters/sqlite.ts";
import { EVALS_TOOLS } from "./app/check-action.ts";
import {
  EVAL_PROFILE,
  EVAL_PROFILE_TEAM,
  evalsFacts,
  JUDGES_EVALS,
  judgesEvals,
} from "./app/field.ts";

export const evals = defineFeature({
  id: "evals",
  tools: [...EVALS_TOOLS, GET_EVAL_ITEM],
  // The judge reads its item in its task input and answers in text (ADR 0162 §5).
  toolless: judgesEvals,
  frontmatter: [EVAL_PROFILE, JUDGES_EVALS],
  facts: evalsFacts,
  factNames: ["judges_evals"],
  teamFrontmatter: [EVAL_PROFILE_TEAM],
  migrations: [EVALS_MIGRATION, EVALS_MIGRATION_V21],
  stores: (db) => ({ evals: new SqliteEvals(db) }),
  external: EVALS_EXTERNAL,
  routes: evalsRoutes,
  cli: [EVALS_CLI],
  onStart: interruptDeadRuns,
});
