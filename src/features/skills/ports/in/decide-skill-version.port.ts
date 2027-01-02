import type { UseCase } from "../../../../core/shared/use-case.ts";
import type { DecideSkillVersionCommand } from "../../commands/decide-skill-version/decide-skill-version.command.ts";
import type { SkillDecisionWrite } from "../../domain/model/skill.ts";

/** Publishes a version that was not rejected, or rejects a draft. */
export interface DecideSkillVersionPort
  extends UseCase<DecideSkillVersionCommand, SkillDecisionWrite> {}
