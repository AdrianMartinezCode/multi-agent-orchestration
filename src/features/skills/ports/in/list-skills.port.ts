import type { UseCase } from "../../../../core/shared/use-case.ts";
import type { SkillListing } from "../../domain/model/skill-detail.ts";
import type { ListSkillsQuery } from "../../queries/list-skills/list-skills.query.ts";

export interface ListSkillsPort
  extends UseCase<ListSkillsQuery, readonly SkillListing[]> {}
