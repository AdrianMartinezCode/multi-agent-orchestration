import type { UseCase } from "../../../../core/shared/use-case.ts";
import type { ChangeSkillCommand } from "../../commands/change-skill/change-skill.command.ts";
import type { WrittenSkill } from "../../domain/model/skill-write.ts";

/** Checks and stores the next version; refuses with every problem at once. */
export interface ChangeSkillPort
  extends UseCase<ChangeSkillCommand, WrittenSkill> {}
