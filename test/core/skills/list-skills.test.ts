import { beforeEach, describe, expect, it } from "vitest";
import {
  Skill,
  type SkillContent,
} from "../../../src/features/skills/domain/model/skill.ts";
import { ListSkillsQuery } from "../../../src/features/skills/queries/list-skills/list-skills.query.ts";
import { ListSkillsUseCase } from "../../../src/features/skills/queries/list-skills/list-skills.use-case.ts";
import { FixedSkillUserReader } from "../fakes/fixed-skill-user.reader.ts";
import { InMemorySkillRepository } from "../fakes/in-memory-skill.repository.ts";

const content: SkillContent = {
  description: "Reviews a change.",
  files: [{ path: "SKILL.md", text: "# Review" }],
  contentHash: "hash-1",
  by: { kind: "human", id: "adrian", task: null },
  why: "First version.",
  tainted: false,
  at: "2027-01-02T00:00:00.000Z",
};

describe("list-skills", () => {
  let repo: InMemorySkillRepository;
  let users: FixedSkillUserReader;
  let listSkills: ListSkillsUseCase;

  const add = (
    id: string,
    name: string,
    { scope = "global", tags = [] as string[], publish = true } = {},
  ) => {
    const write = Skill.create({ id, name, scope, tags }, content, publish);
    repo.add(write.skill, write.version, write.decision);
    return write.skill;
  };

  const list = (...filter: ConstructorParameters<typeof ListSkillsQuery>) =>
    listSkills.execute(new ListSkillsQuery(...filter));

  const ids = (...filter: Parameters<typeof list>) =>
    list(...filter).map((s) => s.skill.id);

  beforeEach(() => {
    repo = new InMemorySkillRepository();
    users = new FixedSkillUserReader({ s1: ["amy"], s2: ["amy", "bob"] });
    listSkills = new ListSkillsUseCase(repo, users);
    add("s1", "alpha", { tags: ["testing"] });
    add("s2", "beta", { scope: "plugin:acme" });
    add("s3", "gamma", { publish: false });
    const old = add("s4", "old");
    repo.save(old, Skill.archive(old, []));
  });

  it("gives each skill with its users, asking for them once", () => {
    const found = list();

    expect(found.map((s) => [s.skill.id, s.usedBy])).toEqual([
      ["s1", ["amy"]],
      ["s2", ["amy", "bob"]],
      ["s3", []],
    ]);
    expect(found[0]).toMatchObject({
      description: "Reviews a change.",
      drafts: 0,
    });
    expect(users.calls).toBe(1);
  });

  it("filters by scope", () => {
    expect(ids({ scope: "plugin:acme" })).toEqual(["s2"]);
  });

  it("filters by tag", () => {
    expect(ids({ tag: "testing" })).toEqual(["s1"]);
  });

  it("filters by the agent that uses them", () => {
    expect(ids({ agent: "bob" })).toEqual(["s2"]);
    expect(ids({ agent: "amy" })).toEqual(["s1", "s2"]);
    expect(ids({ agent: "nobody" })).toEqual([]);
  });

  it("filters by waiting drafts", () => {
    expect(ids({ drafts: true })).toEqual(["s3"]);
  });

  it("leaves archived skills out unless asked for", () => {
    expect(ids()).toEqual(["s1", "s2", "s3"]);
    expect(ids({ all: true })).toEqual(["s1", "s2", "s3", "s4"]);
    expect(ids({ status: "archived" })).toEqual(["s4"]);
    expect(ids({ status: "active" })).toEqual(["s1", "s2", "s3"]);
  });
});
