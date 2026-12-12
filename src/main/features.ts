import { fsMemoryFiles } from "../features/memory/adapters/fs.ts";
import { bindMemoryFiles } from "../features/memory/app/files.ts";

/**
 * Binds the feature ports that code reads without a deps object to their
 * adapters (ADR 0142). Each entry calls it once: `main/cli.ts` and `startStack`;
 * calling it again is harmless.
 */
export function wireFeatures(): void {
  bindMemoryFiles(fsMemoryFiles());
}
