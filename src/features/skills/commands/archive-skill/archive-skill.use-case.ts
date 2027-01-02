// `archive-skill`: archives a skill that no agent lists, or restores one.
import { SkillRefusedError } from "../../domain/errors/skill-refused.error.ts";
import { Skill } from "../../domain/model/skill.ts";
import { skillNamed } from "../../domain/model/skill-named.ts";
import type { ArchiveSkillPort } from "../../ports/in/archive-skill.port.ts";
import type { SkillRepository } from "../../ports/out/skill.repository.ts";
import type { SkillUserReader } from "../../ports/out/skill-user.reader.ts";
import type { ArchiveSkillCommand } from "./archive-skill.command.ts";

export class ArchiveSkillUseCase implements ArchiveSkillPort {
  constructor(
    private readonly skills: Pick<SkillRepository, "findByName" | "save">,
    private readonly users: Pick<SkillUserReader, "usersOf" | "unloadable">,
  ) {}

  execute({ name, archive, scope }: ArchiveSkillCommand): Skill {
    const current = skillNamed(this.skills.findByName(name), name, scope);
    const next = archive ? this.archived(current) : Skill.restore(current);
    this.skills.save(current, next);
    return next;
  }

  private archived(skill: Skill): Skill {
    const next = Skill.archive(skill, this.users.usersOf(skill));
    const unknown = this.users.unloadable();
    if (unknown.length) {
      const problem = `The definition of ${unknown.join(", ")} does not load, so it may list \`${skill.name}\`; fix it first.`;
      throw new SkillRefusedError([{ at: "agents", problem }]);
    }
    return next;
  }
}
