// A skill as a folder on disk, which the CLI reads and writes
// (docs/plan/skill-store/s1-store.md, "Ports").

import type { SkillFile } from "../../domain/model/skill-version.ts";

export type SkillFolderProblem = {
  /** A path below the folder, with `/`; `.` for the folder itself. */
  readonly at: string;
  readonly problem: string;
};

export type SkillFolder = {
  /** Sorted by path, in code unit order. */
  readonly files: readonly SkillFile[];
  /** With any, `files` is not the whole folder. */
  readonly problems: readonly SkillFolderProblem[];
};

export interface SkillFolderGateway {
  /** Every file below `dir`. Links are not followed. Never throws on a bad folder. */
  read(dir: string): SkillFolder;
  /**
   * Makes `dir` hold exactly `files`; with the same files already there it does
   * nothing. Throws SkillRefusedError for a path that would leave the folder,
   * and, unless `force`, for a folder whose files differ.
   */
  write(dir: string, files: readonly SkillFile[], force: boolean): void;
}
