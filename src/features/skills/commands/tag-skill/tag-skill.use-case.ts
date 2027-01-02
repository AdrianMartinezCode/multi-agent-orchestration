// `tag-skill`: replaces the tags of a skill.
import { Skill } from "../../domain/model/skill.ts";
import { skillNamed } from "../../domain/model/skill-named.ts";
import type { TagSkillPort } from "../../ports/in/tag-skill.port.ts";
import type { SkillRepository } from "../../ports/out/skill.repository.ts";
import type { TagSkillCommand } from "./tag-skill.command.ts";

export class TagSkillUseCase implements TagSkillPort {
  constructor(
    private readonly skills: Pick<SkillRepository, "findByName" | "save">,
  ) {}

  execute({ name, tags, scope }: TagSkillCommand): Skill {
    const current = skillNamed(this.skills.findByName(name), name, scope);
    const tagged = Skill.tag(current, tags);
    this.skills.save(current, tagged);
    return tagged;
  }
}
