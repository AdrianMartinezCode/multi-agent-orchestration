import type { UseCase } from "../../../../core/shared/use-case.ts";
import type { SkillDetail } from "../../domain/model/skill-detail.ts";
import type { GetSkillQuery } from "../../queries/get-skill/get-skill.query.ts";

export interface GetSkillPort extends UseCase<GetSkillQuery, SkillDetail> {}
