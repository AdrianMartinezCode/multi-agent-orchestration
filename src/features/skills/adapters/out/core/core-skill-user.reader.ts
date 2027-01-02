// The users of a skill, read off the agent definitions that load.
import type { ListAgentListingsPort } from "../../../../../core/agent/ports/in/list-agent-listings.port.ts";
import { ListAgentListingsQuery } from "../../../../../core/agent/queries/list-agent-listings/list-agent-listings.query.ts";
import { usesSkill } from "../../../domain/model/skill-use.ts";
import type {
  SkillKey,
  SkillUserReader,
} from "../../../ports/out/skill-user.reader.ts";

export class CoreSkillUserReader implements SkillUserReader {
  constructor(private readonly listAgents: ListAgentListingsPort) {}

  usersOf(skill: SkillKey): readonly string[] {
    return this.usersOfEach([skill]).get(skill.id) ?? [];
  }

  usersOfEach(
    skills: readonly SkillKey[],
  ): ReadonlyMap<string, readonly string[]> {
    const specs = this.listings().flatMap((l) => (l.spec ? [l.spec] : []));
    return new Map(
      skills.map((skill) => [
        skill.id,
        specs
          .filter((spec) =>
            spec.skills?.some((s) => usesSkill(s.name, spec.plugin, skill)),
          )
          .map((spec) => spec.id)
          .sort(),
      ]),
    );
  }

  unloadable(): readonly string[] {
    return this.listings()
      .filter((l) => !l.spec)
      .map((l) => l.id)
      .sort();
  }

  private listings() {
    return this.listAgents.execute(new ListAgentListingsQuery());
  }
}
