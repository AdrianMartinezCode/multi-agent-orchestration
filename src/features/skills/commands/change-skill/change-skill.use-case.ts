// `change-skill`: checks and stores the next version of a skill.
import type { Clock } from "../../../../core/shared/clock.ts";
import { SkillRefusedError } from "../../domain/errors/skill-refused.error.ts";
import { Skill } from "../../domain/model/skill.ts";
import { skillNamed } from "../../domain/model/skill-named.ts";
import {
  checkedWrite,
  versionContent,
  type WrittenSkill,
} from "../../domain/model/skill-write.ts";
import type { ChangeSkillPort } from "../../ports/in/change-skill.port.ts";
import type { SkillRepository } from "../../ports/out/skill.repository.ts";
import type { SkillContentGateway } from "../../ports/out/skill-content.gateway.ts";
import type { ChangeSkillCommand } from "./change-skill.command.ts";

export class ChangeSkillUseCase implements ChangeSkillPort {
  constructor(
    private readonly skills: Pick<
      SkillRepository,
      "addVersion" | "decisions" | "findByName" | "list" | "versions"
    >,
    private readonly content: SkillContentGateway,
    private readonly clock: Pick<Clock, "now">,
  ) {}

  execute(command: ChangeSkillCommand): WrittenSkill {
    const { by, basedOn, files, why, tainted, publish } = command;
    const current = skillNamed(
      this.skills.findByName(command.name),
      command.name,
      command.scope,
    );
    const { id, name, scope, latestVersion } = current;
    const latest = this.skills
      .versions(id)
      .find((v) => v.version === latestVersion);
    const read = this.content.read(files);
    const at = new Date(this.clock.now()).toISOString();

    const { skill, version, decision, warnings } = checkedWrite(
      { name, scope, files, frontmatter: read.frontmatter },
      this.skills.list(),
      () => {
        const write = Skill.nextVersion(
          current,
          { ...versionContent(read), by, why, tainted, at },
          { basedOn, publish, decisions: this.skills.decisions(id) },
        );
        // Here and not in the domain: after a rollback the seed may store the
        // latest text again.
        if (read.contentHash === latest?.contentHash) {
          const problem = `Nothing changed: these are the files of version ${latestVersion}.`;
          throw new SkillRefusedError([{ at: "skill", problem }]);
        }
        return write;
      },
    );
    this.skills.addVersion(current, skill, version, decision);
    return { skill, version, warnings };
  }
}
