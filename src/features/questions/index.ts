// Asking the human a question and answering it (ADR 0055) as a feature
// module (ADR 0133). The questions store, dismissal and the held-questions
// list saved with the turn stay in core.
import { defineFeature } from "../adapter-types.ts";
import { QUESTIONS_CLI } from "./adapters/cli.ts";
import { QUESTIONS_EXTERNAL } from "./adapters/mcp.ts";
import { QUESTIONS_MIGRATION } from "./adapters/migration.ts";
import { questionRoutes } from "./adapters/route.ts";
import { QUESTIONS_TOOLS } from "./app/tools.ts";

export const questions = defineFeature({
  id: "questions",
  tools: QUESTIONS_TOOLS,
  external: QUESTIONS_EXTERNAL,
  migrations: [QUESTIONS_MIGRATION],
  routes: questionRoutes,
  cli: QUESTIONS_CLI,
});
