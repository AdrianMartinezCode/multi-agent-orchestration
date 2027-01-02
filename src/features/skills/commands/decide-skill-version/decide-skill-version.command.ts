import type {
  SkillAuthor,
  SkillDecision,
} from "../../domain/model/skill-version.ts";

export class DecideSkillVersionCommand {
  constructor(
    readonly by: SkillAuthor,
    readonly name: string,
    readonly version: number,
    readonly kind: SkillDecision["kind"],
    /** May be left out while one scope alone holds the name. */
    readonly scope?: string,
  ) {}
}
