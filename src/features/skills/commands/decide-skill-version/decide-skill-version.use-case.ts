// `decide-skill-version`: publishes or rejects a version of a skill.
import type { Clock } from "../../../../core/shared/clock.ts";
import { Skill, type SkillDecisionWrite } from "../../domain/model/skill.ts";
import { skillNamed } from "../../domain/model/skill-named.ts";
import type { DecideSkillVersionPort } from "../../ports/in/decide-skill-version.port.ts";
import type { SkillRepository } from "../../ports/out/skill.repository.ts";
import type { DecideSkillVersionCommand } from "./decide-skill-version.command.ts";

export class DecideSkillVersionUseCase implements DecideSkillVersionPort {
  constructor(
    private readonly skills: Pick<
      SkillRepository,
      "decisions" | "findByName" | "save"
    >,
    private readonly clock: Pick<Clock, "now">,
  ) {}

  execute(command: DecideSkillVersionCommand): SkillDecisionWrite {
    const { by, name, version, kind, scope } = command;
    const current = skillNamed(this.skills.findByName(name), name, scope);
    const at = new Date(this.clock.now()).toISOString();
    const write = Skill.decide(
      current,
      { version, kind, by, at },
      this.skills.decisions(current.id),
    );
    this.skills.save(current, write.skill, write.decision);
    return write;
  }
}
