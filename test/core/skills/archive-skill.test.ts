import { describe, expect, it } from "vitest";
import { ArchiveSkillCommand } from "../../../src/features/skills/commands/archive-skill/archive-skill.command.ts";
import { ArchiveSkillUseCase } from "../../../src/features/skills/commands/archive-skill/archive-skill.use-case.ts";
import { SkillConflictError } from "../../../src/features/skills/domain/errors/skill-conflict.error.ts";
import { SkillInUseError } from "../../../src/features/skills/domain/errors/skill-in-use.error.ts";
import { Skill } from "../../../src/features/skills/domain/model/skill.ts";
import type { SkillRepository } from "../../../src/features/skills/ports/out/skill.repository.ts";
import { FixedSkillUserReader } from "../fakes/fixed-skill-user.reader.ts";
import { places, refusal, world } from "./support/skill-use-cases.ts";

/** A world with the published global skill `demo`, its users and a way to archive. */
function withSkill({
  listedBy = [] as string[],
  broken = [] as string[],
} = {}) {
  const made = world();
  const { skill } = made.create();
  const users = new FixedSkillUserReader({ [skill.id]: listedBy }, broken);
  const useCase = new ArchiveSkillUseCase(made.skills, users);
  const run = (archive: boolean) =>
    useCase.execute(new ArchiveSkillCommand("demo", archive));
  return { ...made, skill, users, run };
}

/** `skills`, written to by another right after each read of a name. */
const raced = (skills: SkillRepository) =>
  ({
    findByName(name: string) {
      const found = skills.findByName(name);
      for (const s of found) skills.save(s, Skill.tag(s, []));
      return found;
    },
    get: (id: string) => skills.get(id),
    save: (...args: Parameters<SkillRepository["save"]>) =>
      skills.save(...args),
  }) as unknown as SkillRepository;

describe("archiving a skill", () => {
  it("archives the skill", () => {
    const { skills, skill, run } = withSkill();

    const archived = run(true);

    expect(archived.status).toBe("archived");
    expect(skills.get(skill.id)).toEqual(archived);
  });

  it("restores an archived skill", () => {
    const { skills, skill, archive, run } = withSkill();
    archive(skill);

    const restored = run(false);

    expect(restored.status).toBe("active");
    expect(skills.get(skill.id)).toEqual(restored);
  });

  it("refuses while agents list the skill, naming them", () => {
    const { skills, skill, run } = withSkill({ listedBy: ["builder"] });

    expect(() => run(true)).toThrow(SkillInUseError);
    expect(() => run(true)).toThrow(/builder/);
    expect(skills.get(skill.id)).toEqual(skill);
  });

  it("refuses while a definition does not load, as it may list the skill", () => {
    const { skills, skill, run } = withSkill({ broken: ["amy", "bob"] });

    const problems = refusal(() => run(true));

    expect(places(problems)).toEqual(["agents"]);
    expect(problems[0]?.problem).toMatch(/amy/);
    expect(problems[0]?.problem).toMatch(/bob/);
    expect(problems[0]?.problem).toMatch(/may list/);
    expect(skills.get(skill.id)).toEqual(skill);
  });

  it("restores although agents list it and definitions do not load", () => {
    const { skill, archive, run } = withSkill({
      listedBy: ["builder"],
      broken: ["amy"],
    });
    archive(skill);

    expect(run(false).status).toBe("active");
  });

  it("refuses a skill that changed meanwhile", () => {
    const { skills, users } = withSkill();
    const useCase = new ArchiveSkillUseCase(raced(skills), users);

    expect(() =>
      useCase.execute(new ArchiveSkillCommand("demo", true)),
    ).toThrow(SkillConflictError);
  });
});
