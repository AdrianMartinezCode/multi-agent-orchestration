import { describe, expect, it } from "vitest";
import { DecideSkillVersionCommand } from "../../../src/features/skills/commands/decide-skill-version/decide-skill-version.command.ts";
import { DecideSkillVersionUseCase } from "../../../src/features/skills/commands/decide-skill-version/decide-skill-version.use-case.ts";
import { SkillConflictError } from "../../../src/features/skills/domain/errors/skill-conflict.error.ts";
import { SkillNotFoundError } from "../../../src/features/skills/domain/errors/skill-not-found.error.ts";
import { Skill } from "../../../src/features/skills/domain/model/skill.ts";
import type { SkillDecision } from "../../../src/features/skills/domain/model/skill-version.ts";
import type { SkillRepository } from "../../../src/features/skills/ports/out/skill.repository.ts";
import {
  human,
  NOW,
  places,
  refusal,
  world,
} from "./support/skill-use-cases.ts";

const clock = { now: () => Date.parse(NOW) };

function decider(skills: SkillRepository) {
  const useCase = new DecideSkillVersionUseCase(skills, clock);
  return (
    version: number,
    kind: SkillDecision["kind"],
    { name = "demo", scope }: { name?: string; scope?: string } = {},
  ) =>
    useCase.execute(
      new DecideSkillVersionCommand(human, name, version, kind, scope),
    );
}

/** A world with the published global skill `demo` and a way to decide. */
function withSkill() {
  const made = world();
  const { skill } = made.create();
  return { ...made, skill, decide: decider(made.skills) };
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
    decisions: (id: string) => skills.decisions(id),
    save: (...args: Parameters<SkillRepository["save"]>) =>
      skills.save(...args),
  }) as unknown as SkillRepository;

describe("deciding a skill version", () => {
  it("publishes a draft and stores who decided and when", () => {
    const { skills, skill, change, decide } = withSkill();
    change({ publish: false });

    const decided = decide(2, "published");

    expect(decided.skill.publishedVersion).toBe(2);
    expect(decided.decision).toMatchObject({
      version: 2,
      kind: "published",
      by: human,
      at: NOW,
    });
    expect(skills.get(skill.id)).toEqual(decided.skill);
    expect(skills.decisions(skill.id).at(-1)).toEqual(decided.decision);
  });

  it("publishes an older version again", () => {
    const { skills, skill, change, decide } = withSkill();
    change();

    decide(1, "published");

    expect(skills.get(skill.id)).toMatchObject({
      latestVersion: 2,
      publishedVersion: 1,
    });
  });

  it("rejects a draft and leaves the published version", () => {
    const { skills, skill, change, decide } = withSkill();
    change({ publish: false });

    decide(2, "rejected");

    expect(skills.get(skill.id)?.publishedVersion).toBe(1);
    expect(skills.decisions(skill.id).at(-1)).toMatchObject({
      version: 2,
      kind: "rejected",
    });
  });

  it("refuses to reject a published version", () => {
    const { skills, decide } = withSkill();
    const stored = skills.revision();

    const problems = refusal(() => decide(1, "rejected"));

    expect(places(problems)).toEqual(["version"]);
    expect(skills.revision()).toBe(stored);
  });

  it("refuses to publish a rejected version", () => {
    const { skills, change, decide } = withSkill();
    change({ publish: false });
    decide(2, "rejected");
    const stored = skills.revision();

    const problems = refusal(() => decide(2, "published"));

    expect(places(problems)).toEqual(["version"]);
    expect(skills.revision()).toBe(stored);
  });

  it("does not find an unknown version", () => {
    const { decide } = withSkill();

    expect(() => decide(7, "published")).toThrow(SkillNotFoundError);
  });

  it("does not find an unknown name", () => {
    const { decide } = withSkill();

    expect(() => decide(1, "published", { name: "nothing" })).toThrow(
      SkillNotFoundError,
    );
  });

  it("asks for the scope when two scopes hold the name", () => {
    const { skills, create } = world();
    const decide = decider(skills);
    const first = create({ scope: "project:p1" }).skill;
    const second = create({ scope: "project:p2", publish: false }).skill;

    const problems = refusal(() => decide(1, "published"));
    decide(1, "published", { scope: "project:p2" });

    expect(places(problems)).toEqual(["scope"]);
    expect(skills.get(second.id)?.publishedVersion).toBe(1);
    expect(skills.get(first.id)).toEqual(first);
  });

  it("refuses a skill that changed meanwhile", () => {
    const { skills, change } = withSkill();
    change({ publish: false });
    const decide = decider(raced(skills));

    expect(() => decide(2, "published")).toThrow(SkillConflictError);
  });
});
