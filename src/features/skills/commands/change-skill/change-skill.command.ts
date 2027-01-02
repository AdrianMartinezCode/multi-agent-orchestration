import type {
  SkillAuthor,
  SkillFile,
} from "../../domain/model/skill-version.ts";

export class ChangeSkillCommand {
  constructor(
    readonly by: SkillAuthor,
    readonly name: string,
    /** The version the writer read. */
    readonly basedOn: number,
    readonly files: readonly SkillFile[],
    readonly why: string,
    readonly tainted: boolean,
    /** Publishes the next version; keeps it a draft otherwise. */
    readonly publish: boolean,
    /** May be left out while one scope alone holds the name. */
    readonly scope?: string,
  ) {}
}
