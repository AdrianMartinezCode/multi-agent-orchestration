import type { UseCase } from "../../../../core/shared/use-case.ts";
import type { CreateSkillCommand } from "../../commands/create-skill/create-skill.command.ts";
import type { WrittenSkill } from "../../domain/model/skill-write.ts";

/** Checks a skill and stores version 1; refuses with every problem at once. */
export interface CreateSkillPort
  extends UseCase<CreateSkillCommand, WrittenSkill> {}
