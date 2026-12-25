// Feedback on task results (ADR 0126) as a feature module (ADR 0128).
import { defineFeature } from "../adapter-types.ts";
import { createClaudeReader } from "./adapters/claude-reader.ts";
import { createClaudeReviewer } from "./adapters/claude-reviewer.ts";
import { FEEDBACK_CLI } from "./adapters/cli.ts";
import {
  FEEDBACK_MIGRATION,
  FEEDBACK_MIGRATION_V25,
  FEEDBACK_MIGRATION_V26,
} from "./adapters/migration.ts";
import { feedbackRoutes, setReactionReader } from "./adapters/route.ts";
import {
  SqliteFeedback,
  SqliteReactionReads,
  SqliteReactionSettings,
} from "./adapters/sqlite.ts";
import { GIVE_FEEDBACK } from "./app/agent-tool.ts";
import { FEEDBACK_EXTERNAL } from "./app/external.ts";
import { feedbackFacts, HANDLES_FEEDBACK } from "./app/field.ts";
import { defaultNoteReviewer, noteReviewStep } from "./app/review-step.ts";
import { FEEDBACK_TOOLS } from "./app/tools.ts";

export const feedback = defineFeature({
  id: "feedback",
  tools: [...FEEDBACK_TOOLS, GIVE_FEEDBACK],
  frontmatter: [HANDLES_FEEDBACK],
  facts: feedbackFacts,
  factNames: ["handles_feedback"],
  migrations: [
    FEEDBACK_MIGRATION,
    FEEDBACK_MIGRATION_V25,
    FEEDBACK_MIGRATION_V26,
  ],
  stores: (db) => ({
    feedback: new SqliteFeedback(db),
    reactionSettings: new SqliteReactionSettings(db),
    reactionReads: new SqliteReactionReads(db),
  }),
  routes: feedbackRoutes,
  // The rated agent reviews a proposed note before the human is asked (ADR 0184).
  interceptors: [noteReviewStep],
  onStart() {
    // The reaction reader calls the `claude` CLI; tests set a fake (ADR 0172).
    setReactionReader(createClaudeReader());
    // So does the note reviewer, unless a test chose one first (ADR 0184).
    defaultNoteReviewer(createClaudeReviewer());
  },
  cli: [FEEDBACK_CLI],
  external: FEEDBACK_EXTERNAL,
  // Its curator writes notes with the memory feature's code.
  dependsOn: ["memory"],
});
