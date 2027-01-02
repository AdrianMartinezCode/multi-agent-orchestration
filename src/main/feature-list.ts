import type { FullFeature } from "../features/adapter-types.ts";
import { approvals } from "../features/approvals/index.ts";
import { channels } from "../features/channels/index.ts";
import { evals } from "../features/evals/index.ts";
import { feedback } from "../features/feedback/index.ts";
import { ClaudePersonalNotesReader } from "../features/memory/adapters/out/fs/claude-personal-notes.reader.ts";
import { FsTopicRepository } from "../features/memory/adapters/out/fs/fs-topic.repository.ts";
import { GitProjectRepoReader } from "../features/memory/adapters/out/git/git-project-repo.reader.ts";
import { memoryFeature, memoryReads } from "../features/memory/index.ts";
import { plans } from "../features/plans/index.ts";
import { plugins } from "../features/plugins/index.ts";
import { questions } from "../features/questions/index.ts";
import { skills } from "../features/skills/index.ts";
import { tasks } from "../features/tasks/index.ts";
import { workflows } from "../features/workflows/index.ts";

/** Memory's two reads, which `featureUseCases` shares with its feature. */
export const MEMORY_READS = memoryReads({
  topics: new FsTopicRepository(),
  // Reads the environment lazily, so a test can point it elsewhere.
  personalNotes: new ClaudePersonalNotesReader(),
  projectRepos: new GitProjectRepoReader(),
});

/** Every feature, in load order (ADR 0128). `wireFeatures` installs it at start. */
export const FEATURES: FullFeature[] = [
  // First, so agents see the task tools right after send_message (ADR 0137).
  tasks,
  workflows,
  plans,
  memoryFeature(MEMORY_READS),
  feedback,
  questions,
  approvals,
  plugins,
  evals,
  channels,
  skills,
];
