// Asking the human a question and answering it (ADR 0055) as a feature
// module (ADR 0133). The questions store, dismissal and the held-questions
// list saved with the turn stay in core.
import { defineFeature } from "../adapter-types.ts";
import { QUESTIONS_CLI } from "./adapters/cli.ts";
import { questionRoutes } from "./adapters/route.ts";
import { QUESTIONS_TOOLS } from "./app/tools.ts";

export const questions = defineFeature({
  id: "questions",
  tools: QUESTIONS_TOOLS,
  routes: questionRoutes,
  cli: QUESTIONS_CLI,
});
