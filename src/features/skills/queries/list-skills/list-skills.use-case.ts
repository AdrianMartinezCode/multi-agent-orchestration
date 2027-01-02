// `list-skills`: the summaries a filter allows, each with the agents that list
// it. Archived ones are left out unless asked for.
import type { SkillListing } from "../../domain/model/skill-detail.ts";
import type { SkillChange } from "../../domain/model/skill-summary.ts";
import type { ListSkillsPort } from "../../ports/in/list-skills.port.ts";
import type { SkillRepository } from "../../ports/out/skill.repository.ts";
import type { SkillUserReader } from "../../ports/out/skill-user.reader.ts";
import type { ListSkillsQuery } from "./list-skills.query.ts";

export class ListSkillsUseCase implements ListSkillsPort {
  constructor(
    private readonly skills: Pick<SkillRepository, "list" | "lastChanges">,
    private readonly users: Pick<SkillUserReader, "usersOfEach">,
  ) {}

  execute({ filter }: ListSkillsQuery): readonly SkillListing[] {
    const { agent, all, ...stored } = filter;
    const status = stored.status ?? (all ? undefined : "active");
    const found = this.skills.list({
      ...stored,
      ...(status && { status }),
    });
    const users = this.users.usersOfEach(found.map((s) => s.skill));
    const changes = this.skills.lastChanges();
    const listed = found.map((summary) => ({
      ...summary,
      usedBy: users.get(summary.skill.id) ?? [],
      // Every skill has a version 1, so it has a last change.
      changed: changes.get(summary.skill.id) as SkillChange,
    }));
    return agent === undefined
      ? listed
      : listed.filter((s) => s.usedBy.includes(agent));
  }
}
