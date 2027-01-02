import { beforeEach, describe, expect, it } from "vitest";
import { SkillNotFoundError } from "../../../src/features/skills/domain/errors/skill-not-found.error.ts";
import {
  Skill,
  type SkillContent,
  type SkillVersionWrite,
} from "../../../src/features/skills/domain/model/skill.ts";
import { GetSkillQuery } from "../../../src/features/skills/queries/get-skill/get-skill.query.ts";
import { GetSkillUseCase } from "../../../src/features/skills/queries/get-skill/get-skill.use-case.ts";
import { FixedSkillUserReader } from "../fakes/fixed-skill-user.reader.ts";
import { InMemorySkillRepository } from "../fakes/in-memory-skill.repository.ts";

const content = (text: string): SkillContent => ({
  description: "Reviews a change.",
  files: [{ path: "SKILL.md", text }],
  contentHash: `hash-${text}`,
  by: { kind: "human", id: "adrian", task: null },
  why: "Better.",
  tainted: false,
  at: "2027-01-02T00:00:00.000Z",
});

describe("get-skill", () => {
  let repo: InMemorySkillRepository;
  let getSkill: GetSkillUseCase;

  beforeEach(() => {
    repo = new InMemorySkillRepository();
    getSkill = new GetSkillUseCase(
      repo,
      new FixedSkillUserReader({ s1: ["amy", "bob"] }),
    );
  });

  const add = (id: string, name: string, scope = "global", publish = true) => {
    const write = Skill.create({ id, name, scope }, content("one"), publish);
    repo.add(write.skill, write.version, write.decision);
    return write.skill;
  };

  const addNext = (
    read: Skill,
    text: string,
    publish = false,
  ): SkillVersionWrite => {
    const next = Skill.nextVersion(read, content(text), {
      basedOn: read.latestVersion,
      publish,
      decisions: repo.decisions(read.id),
    });
    repo.addVersion(read, next.skill, next.version, next.decision);
    return next;
  };

  const get = (ref: string, version?: number) =>
    getSkill.execute(new GetSkillQuery(ref, version));

  const refusal = (ref: string, version?: number): string => {
    try {
      get(ref, version);
    } catch (error) {
      expect(error).toBeInstanceOf(SkillNotFoundError);
      return (error as Error).message;
    }
    throw new Error(`${ref} was found`);
  };

  it("gives the skill with its texts, versions, decisions and users", () => {
    const { skill } = addNext(add("s1", "review"), "two");

    const detail = get("s1");

    expect(detail.skill).toEqual(skill);
    expect(detail.version).toEqual(repo.version("s1", 1));
    expect(detail.versions).toEqual(repo.versions("s1"));
    expect(detail.decisions).toEqual(repo.decisions("s1"));
    expect(detail.drafts).toEqual([2]);
    expect(detail.usedBy).toEqual(["amy", "bob"]);
  });

  it("finds the global skill by name and by shared name", () => {
    add("s1", "review");
    add("s2", "review", "plugin:acme");

    expect(get("review").skill.id).toBe("s1");
    expect(get("shared:review").skill.id).toBe("s1");
  });

  it("finds the one project skill of a name", () => {
    add("s1", "review", "project:p1");

    expect(get("review").skill.id).toBe("s1");
    expect(get("shared:review").skill.id).toBe("s1");
  });

  it("names the ids when several projects have the name", () => {
    add("s7", "review", "project:p1");
    add("s8", "review", "project:p2");

    const message = refusal("review");

    expect(message).toContain("s7");
    expect(message).toContain("s8");
  });

  it("finds a plugin's skill by shared:<plugin>.<name>", () => {
    add("s1", "review");
    add("s2", "review", "plugin:acme");

    expect(get("shared:acme.review").skill.id).toBe("s2");
  });

  it("suggests the plugin ref for a name only a plugin has", () => {
    add("s2", "deploy", "plugin:acme");

    expect(refusal("deploy")).toContain("shared:acme.deploy");
  });

  it("reads the version asked for, over the one the ref pins", () => {
    addNext(addNext(add("s1", "review"), "two", true).skill, "three", true);

    expect(get("review@2").version.version).toBe(2);
    expect(get("review@2", 1).version.version).toBe(1);
    expect(get("s1", 2).version.version).toBe(2);
    expect(get("review").version.version).toBe(3);
  });

  it("reads the latest version while nothing is published", () => {
    addNext(add("s1", "review", "global", false), "two");

    const detail = get("review");

    expect(detail.version.version).toBe(2);
    expect(detail.drafts).toEqual([1, 2]);
  });

  it("reads a draft by its number", () => {
    addNext(add("s1", "review"), "two");

    expect(get("review", 2).version.files).toEqual([
      { path: "SKILL.md", text: "two" },
    ]);
  });

  it("names the latest version for a missing one", () => {
    addNext(addNext(add("s1", "review"), "two").skill, "three");

    expect(refusal("review", 9)).toMatch(/\b3\b/);
    expect(refusal("review@9")).toMatch(/\b3\b/);
  });

  it("refuses an unknown ref and an unreadable text", () => {
    add("s1", "review");

    expect(refusal("nothing")).toContain("nothing");
    expect(refusal("Not a ref!")).toContain("Not a ref!");
    expect(() => get("shared:acme.review")).toThrow(SkillNotFoundError);
  });

  it("reads an archived skill", () => {
    const skill = add("s1", "review");
    repo.save(skill, Skill.archive(skill, []));

    expect(get("review").skill.status).toBe("archived");
  });
});
