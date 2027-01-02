import type {
  SkillAuthor,
  SkillFile,
} from "../../domain/model/skill-version.ts";

export class CreateSkillCommand {
  constructor(
    readonly by: SkillAuthor,
    /** The one `SKILL.md` gives. */
    readonly name: string,
    readonly files: readonly SkillFile[],
    readonly why: string,
    readonly tainted: boolean,
    /** Publishes version 1; keeps it a draft otherwise. */
    readonly publish: boolean,
    readonly scope: string = "global",
    readonly tags: readonly string[] = [],
  ) {}
}
