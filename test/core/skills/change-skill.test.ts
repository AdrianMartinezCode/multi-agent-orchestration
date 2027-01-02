import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { SqliteSkillRepository } from "../../../src/features/skills/adapters/out/sqlite/sqlite-skill.repository.ts";
import { SkillConflictError } from "../../../src/features/skills/domain/errors/skill-conflict.error.ts";
import { SkillNotFoundError } from "../../../src/features/skills/domain/errors/skill-not-found.error.ts";
import {
  filesOf,
  gateway,
  human,
  NOW,
  places,
  refusal,
  world,
} from "./support/skill-use-cases.ts";

const better = filesOf("demo", "Cuts a release.", "Do it better.");

/** A world with the published global skill `demo`. */
function withSkill() {
  const made = world();
  const { skill } = made.create();
  return { ...made, skill };
}

describe("changing a skill", () => {
  it("stores the next version and publishes it", () => {
    const { skills, skill, change } = withSkill();

    const next = change({ files: better, why: "Clearer.", tainted: true });

    expect(skills.get(skill.id)).toEqual(next.skill);
    expect(next.skill).toMatchObject({
      latestVersion: 2,
      publishedVersion: 2,
    });
    expect(skills.version(skill.id, 2)).toEqual(next.version);
    expect(next.version).toMatchObject({
      version: 2,
      basedOn: 1,
      why: "Clearer.",
      tainted: true,
      at: NOW,
      contentHash: gateway.read(better).contentHash,
    });
    expect(next.version.files).toStrictEqual(better);
    expect(skills.decisions(skill.id)).toMatchObject([
      { version: 1, kind: "published" },
      { version: 2, kind: "published" },
    ]);
    expect(next.warnings).toEqual([]);
  });

  it("keeps a draft and leaves the published version", () => {
    const { skills, skill, change } = withSkill();

    change({ publish: false });

    expect(skills.get(skill.id)).toMatchObject({
      latestVersion: 2,
      publishedVersion: 1,
    });
    expect(skills.decisions(skill.id)).toHaveLength(1);
  });

  it("refuses a blank why along with the content errors", () => {
    const { skills, change } = withSkill();
    const before = skills.revision();
    const files = filesOf("demo", "Cuts a release.", "!`ls`");

    const problems = refusal(() => change({ why: "  \n ", files }));

    expect(places(problems)).toEqual(
      expect.arrayContaining(["why", "SKILL.md"]),
    );
    expect(skills.revision()).toBe(before);
  });

  it("refuses a change from an older version than a draft, naming the latest", () => {
    const { skills, change } = withSkill();
    change({ publish: false });
    const before = skills.revision();
    const late = () =>
      change({ files: filesOf("demo", "Cuts a release.", "Another way.") });

    expect(late).toThrow(SkillConflictError);
    expect(late).toThrow(/version 2/);
    expect(skills.revision()).toBe(before);
  });

  it("refuses content that is the same as the latest version's", () => {
    const { skills, change } = withSkill();
    change({ files: better, publish: false });
    const before = skills.revision();

    const problems = refusal(() => change({ basedOn: 2, files: better }));

    expect(problems.map((p) => p.problem).join("\n")).toContain(
      "Nothing changed",
    );
    expect(skills.revision()).toBe(before);
  });

  it("refuses with every check error at once and stores nothing", () => {
    const { skills, change } = withSkill();
    const before = skills.revision();
    const files = [
      ...filesOf("demo", "Cuts a release.", "!`ls`"),
      { path: "../x", text: "notes" },
    ];

    const problems = refusal(() => change({ files }));

    expect(places(problems)).toEqual(
      expect.arrayContaining(["SKILL.md", "../x"]),
    );
    expect(skills.revision()).toBe(before);
  });

  it("does not find an unknown name", () => {
    const { change } = withSkill();

    expect(() => change({ name: "nothing" })).toThrow(SkillNotFoundError);
  });

  it("changes the only skill of the name when no scope is given", () => {
    const { skills, create, change } = world();
    const { skill } = create({ scope: "plugin:x" });

    change();

    expect(skills.get(skill.id)?.latestVersion).toBe(2);
  });

  it("refuses a name that two scopes hold when no scope is given", () => {
    const { skills, create, change } = withSkill();
    create({ scope: "plugin:x" });
    const before = skills.revision();

    const problems = refusal(() => change());

    expect(places(problems)).toContain("scope");
    expect(skills.revision()).toBe(before);
  });

  it("changes the skill of the given scope", () => {
    const { skills, skill, create, change } = withSkill();
    const plugin = create({ scope: "plugin:x" }).skill;

    change({ scope: "plugin:x" });

    expect(skills.get(plugin.id)?.latestVersion).toBe(2);
    expect(skills.get(skill.id)?.latestVersion).toBe(1);
  });

  it("changes an archived skill, which stays archived", () => {
    const { skills, skill, change, archive } = withSkill();
    archive(skill);

    change();

    expect(skills.get(skill.id)).toMatchObject({
      status: "archived",
      latestVersion: 2,
    });
  });

  it("keeps what was created and changed in the SQLite store", () => {
    const dir = mkdtempSync(join(tmpdir(), "skills-test-"));
    const db = openDatabase(join(dir, "agents.db"));
    try {
      const { skills, create, change } = world(new SqliteSkillRepository(db));
      const { skill } = create({ by: human });

      const next = change({ by: human, files: better });

      expect(skills.get(skill.id)).toEqual(next.skill);
      expect(skills.version(skill.id, 2)).toEqual(next.version);
      expect(skills.version(skill.id, 1)?.files).toEqual(filesOf());
      expect(skills.decisions(skill.id)).toMatchObject([
        { version: 1, kind: "published", by: human },
        { version: 2, kind: "published", by: human },
      ]);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
