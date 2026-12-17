import {
  defaultClaudeConfigDir,
  fsClaudeNotes,
} from "../features/memory/adapters/claude-fs.ts";
import { fsMemoryFiles } from "../features/memory/adapters/fs.ts";
import { bindClaudeNotes } from "../features/memory/app/claude.ts";
import { bindMemoryFiles } from "../features/memory/app/files.ts";

/**
 * Binds the feature ports that code reads without a deps object to their
 * adapters (ADR 0142). Each entry calls it once: `main/cli.ts` and `startStack`;
 * calling it again is harmless.
 */
export function wireFeatures(): void {
  bindMemoryFiles(fsMemoryFiles());
  // Read lazily from the environment, so a test can point it elsewhere.
  bindClaudeNotes(fsClaudeNotes(defaultClaudeConfigDir()));
}
