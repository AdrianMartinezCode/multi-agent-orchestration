// `create-skill`: checks a skill and stores version 1.
import type { Clock } from "../../../../core/shared/clock.ts";
import type { IdGenerator } from "../../../../core/shared/id.generator.ts";
import { SkillNameTakenError } from "../../domain/errors/skill-name-taken.error.ts";
import { Skill } from "../../domain/model/skill.ts";
import {
  checkedWrite,
  versionContent,
  type WrittenSkill,
} from "../../domain/model/skill-write.ts";
import type { CreateSkillPort } from "../../ports/in/create-skill.port.ts";
import type { SkillRepository } from "../../ports/out/skill.repository.ts";
import type { SkillContentGateway } from "../../ports/out/skill-content.gateway.ts";
import type { CreateSkillCommand } from "./create-skill.command.ts";

export class CreateSkillUseCase implements CreateSkillPort {
  constructor(
    private readonly skills: Pick<
      SkillRepository,
      "add" | "findByName" | "list"
    >,
    private readonly content: SkillContentGateway,
    private readonly ids: Pick<IdGenerator, "uuid">,
    private readonly clock: Pick<Clock, "now">,
  ) {}

  execute(command: CreateSkillCommand): WrittenSkill {
    const { by, name, files, why, tainted, publish, scope, tags } = command;
    const holder = this.skills.findByName(name).find((s) => s.scope === scope);
    if (holder) {
      const archived = holder.status === "archived";
      throw new SkillNameTakenError(name, holder.scope, archived);
    }
    const read = this.content.read(files);
    const at = new Date(this.clock.now()).toISOString();
    const { skill, version, decision, warnings } = checkedWrite(
      { name, scope, files, frontmatter: read.frontmatter },
      this.skills.list(),
      () =>
        Skill.create(
          { id: this.ids.uuid(), name, scope, tags },
          { ...versionContent(read), by, why, tainted, at },
          publish,
        ),
    );
    this.skills.add(skill, version, decision);
    return { skill, version, warnings };
  }
}
