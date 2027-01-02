import type { UseCase } from "../../../../core/shared/use-case.ts";
import type { SkillFile } from "../../domain/model/skill-version.ts";
import type { ReadSkillFolderQuery } from "../../queries/read-skill-folder/read-skill-folder.query.ts";

export type SkillFolderRead = {
  /** Sorted by path. */
  readonly files: readonly SkillFile[];
  /** With any, `files` is not the whole folder. */
  readonly problems: readonly {
    readonly at: string;
    readonly problem: string;
  }[];
  /** The one `SKILL.md` gives; null when it gives none. */
  readonly name: string | null;
};

/** Reads a folder that holds a skill. Never throws on a bad folder. */
export interface ReadSkillFolderPort
  extends UseCase<ReadSkillFolderQuery, SkillFolderRead> {}
