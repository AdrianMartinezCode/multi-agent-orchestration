import type { UseCase } from "../../../../core/shared/use-case.ts";
import type { ArchiveSkillCommand } from "../../commands/archive-skill/archive-skill.command.ts";
import type { Skill } from "../../domain/model/skill.ts";

/**
 * Archives or restores a skill. An archive is refused while an agent lists it or
 * an agent's definition does not load.
 */
export interface ArchiveSkillPort extends UseCase<ArchiveSkillCommand, Skill> {}
