import type { SkillFile } from "../../domain/model/skill-version.ts";

export class WriteSkillFolderCommand {
  constructor(
    readonly dir: string,
    /** All the folder is to hold. */
    readonly files: readonly SkillFile[],
    /** Replaces a folder whose files differ. */
    readonly force: boolean,
  ) {}
}
