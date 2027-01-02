import type { UseCase } from "../../../../core/shared/use-case.ts";
import type { WriteSkillFolderCommand } from "../../commands/write-skill-folder/write-skill-folder.command.ts";

/**
 * Makes a folder hold exactly a skill's files; refuses a folder whose files
 * differ unless forced.
 */
export interface WriteSkillFolderPort
  extends UseCase<WriteSkillFolderCommand, void> {}
