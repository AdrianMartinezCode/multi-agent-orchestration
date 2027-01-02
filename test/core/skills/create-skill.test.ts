import { describe, expect, it } from "vitest";
import { SkillNameTakenError } from "../../../src/features/skills/domain/errors/skill-name-taken.error.ts";
import {
  builder,
  filesOf,
  gateway,
  NOW,
  places,
  refusal,
  world,
} from "./support/skill-use-cases.ts";

const likeAnother = (name: string) => filesOf(name, "Cuts a release.");

describe("creating a skill", () => {
  it("stores version 1, published, with who wrote it, why and when", () => {
    const { skills, create } = world();
    const files = filesOf("demo", "Cuts a release.");
    const read = gateway.read(files);

    const made = create({ files, why: "Needed.", tainted: true });

    const { id } = made.skill;
    expect(skills.get(id)).toEqual(made.skill);
    expect(made.skill).toMatchObject({
      name: "demo",
      status: "active",
      latestVersion: 1,
      publishedVersion: 1,
    });
    expect(skills.version(id, 1)).toEqual(made.version);
    expect(made.version).toMatchObject({
      skillId: id,
      version: 1,
      basedOn: null,
      by: builder,
      why: "Needed.",
      tainted: true,
      at: NOW,
      description: "Cuts a release.",
      contentHash: read.contentHash,
    });
    expect(made.version.files).toStrictEqual(files);
    expect(skills.decisions(id)).toMatchObject([
      { version: 1, kind: "published", by: builder, at: NOW },
    ]);
    expect(made.warnings).toEqual([]);
  });

  it("keeps a draft when not asked to publish", () => {
    const { skills, create } = world();

    const { skill } = create({ publish: false });

    expect(skills.get(skill.id)?.publishedVersion).toBeNull();
    expect(skills.version(skill.id, 1)).not.toBeNull();
    expect(skills.decisions(skill.id)).toEqual([]);
  });

  it("stores the scope and the tags", () => {
    const { skills, create } = world();

    const { skill } = create({ scope: "plugin:x", tags: ["testing"] });

    expect(skills.get(skill.id)).toMatchObject({
      scope: "plugin:x",
      tags: ["testing"],
    });
  });

  it("refuses with every problem at once and stores nothing", () => {
    const { skills, create } = world();
    const before = skills.revision();
    const files = [
      ...filesOf("demo", "Cuts a release.", "!`ls`"),
      { path: "../x", text: "notes" },
    ];

    const problems = refusal(() => create({ files }));

    expect(places(problems)).toContain("SKILL.md");
    expect(places(problems)).toContain("../x");
    expect(skills.revision()).toBe(before);
    expect(skills.findByName("demo")).toEqual([]);
  });

  it.each([
    ["scope", { scope: "nowhere" }],
    ["tags", { tags: ["made-up"] }],
  ])("refuses bad %s in the same list as the content", (at, wrong) => {
    const { skills, create } = world();
    const before = skills.revision();
    const files = filesOf("demo", "Cuts a release.", "!`ls`");

    const problems = refusal(() => create({ files, ...wrong }));

    expect(places(problems)).toEqual(expect.arrayContaining([at, "SKILL.md"]));
    expect(skills.revision()).toBe(before);
  });

  it("stores a skill with a warning and returns it", () => {
    const { skills, create } = world();
    const files = filesOf("demo", "Cuts a release.", "line\n".repeat(501));

    const { skill, warnings } = create({ files });

    expect(warnings).toMatchObject([{ at: "SKILL.md", level: "warning" }]);
    expect(skills.get(skill.id)).not.toBeNull();
  });

  it("warns of a description like another stored skill's", () => {
    const { skills, create } = world();
    create({ name: "shipping", files: likeAnother("shipping") });

    const { skill, warnings } = create({ files: likeAnother("demo") });

    expect(warnings).toMatchObject([{ at: "description", level: "warning" }]);
    expect(warnings[0]?.problem).toContain("shipping");
    expect(skills.get(skill.id)).not.toBeNull();
  });

  it("does not compare the description with an archived skill's", () => {
    const { create, archive } = world();
    const old = create({ name: "shipping", files: likeAnother("shipping") });
    archive(old.skill);

    const { warnings } = create({ files: likeAnother("demo") });

    expect(warnings).toEqual([]);
  });

  it.each([
    ["global", "project:a", false],
    ["project:a", "global", false],
    ["global", "project:a", true],
    ["project:a", "global", true],
  ])(
    "refuses a name held in %s for a skill of %s (holder archived: %s)",
    (held, scope, archived) => {
      const { skills, create, archive } = world();
      const holder = create({ scope: held });
      if (archived) archive(holder.skill);
      const before = skills.revision();

      const problems = refusal(() => create({ scope }));

      expect(places(problems)).toContain("scope");
      expect(skills.revision()).toBe(before);
    },
  );

  it("refuses a name taken in the scope, saying to choose another", () => {
    const { skills, create } = world();
    create();
    const before = skills.revision();

    expect(() => create()).toThrow(SkillNameTakenError);
    expect(() => create()).toThrow(/another name/i);
    expect(skills.revision()).toBe(before);
  });

  it("says to restore the archived skill that has the name", () => {
    const { skills, create, archive } = world();
    archive(create().skill);
    const before = skills.revision();

    expect(() => create()).toThrow(SkillNameTakenError);
    expect(() => create()).toThrow(/archived/i);
    expect(() => create()).toThrow(/restore/i);
    expect(skills.revision()).toBe(before);
  });
});
