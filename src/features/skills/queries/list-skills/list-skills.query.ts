import type { SkillFilter } from "../../domain/model/skill-summary.ts";

export class ListSkillsQuery {
  constructor(
    readonly filter: SkillFilter & {
      /** Only those this agent lists. */
      readonly agent?: string;
      /** Archived ones too; else they need `status: "archived"`. */
      readonly all?: boolean;
    } = {},
  ) {}
}
