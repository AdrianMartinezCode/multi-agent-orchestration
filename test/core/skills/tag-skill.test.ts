import { describe, expect, it } from "vitest";
import { TagSkillCommand } from "../../../src/features/skills/commands/tag-skill/tag-skill.command.ts";
import { TagSkillUseCase } from "../../../src/features/skills/commands/tag-skill/tag-skill.use-case.ts";
import { SkillConflictError } from "../../../src/features/skills/domain/errors/skill-conflict.error.ts";
import { Skill } from "../../../src/features/skills/domain/model/skill.ts";
import type { SkillRepository } from "../../../src/features/skills/ports/out/skill.repository.ts";
import { places, refusal, world } from "./support/skill-use-cases.ts";

function tagger(skills: SkillRepository) {
  const useCase = new TagSkillUseCase(skills);
  return (tags: string[]) => useCase.execute(new TagSkillCommand("demo", tags));
}

/** A world with the global skill `demo`, tagged `ui`. */
function withSkill() {
  const made = world();
  const { skill } = made.create({ tags: ["ui"] });
  return { ...made, skill, tag: tagger(made.skills) };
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

describe("tagging a skill", () => {
  it("replaces the tags", () => {
    const { skills, skill, tag } = withSkill();

    const tagged = tag(["testing", "review"]);

    expect(tagged.tags).toEqual(["testing", "review"]);
    expect(skills.get(skill.id)).toEqual(tagged);
  });

  it("clears the tags with an empty list", () => {
    const { skills, skill, tag } = withSkill();

    tag([]);

    expect(skills.get(skill.id)?.tags).toEqual([]);
  });

  it("refuses an unknown tag, listing the known ones", () => {
    const { skills, tag } = withSkill();
    const stored = skills.revision();

    const problems = refusal(() => tag(["review", "nope"]));

    expect(places(problems)).toEqual(["tags"]);
    expect(problems[0]?.problem).toContain(
      "testing, ui, review, evals, ml, planning, research, ops, onboarding, architecture, writing",
    );
    expect(skills.revision()).toBe(stored);
  });

  it("refuses a skill that changed meanwhile", () => {
    const { skills } = withSkill();
    const tag = tagger(raced(skills));

    expect(() => tag(["review"])).toThrow(SkillConflictError);
  });
});
