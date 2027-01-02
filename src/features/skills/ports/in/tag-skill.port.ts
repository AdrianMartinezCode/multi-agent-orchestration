import type { UseCase } from "../../../../core/shared/use-case.ts";
import type { TagSkillCommand } from "../../commands/tag-skill/tag-skill.command.ts";
import type { Skill } from "../../domain/model/skill.ts";

/** Replaces the tags of a skill. */
export interface TagSkillPort extends UseCase<TagSkillCommand, Skill> {}
