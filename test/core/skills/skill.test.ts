import { describe, expect, it } from "vitest";
import type { DomainError } from "../../../src/core/shared/domain.error.ts";
import { SkillConflictError } from "../../../src/features/skills/domain/errors/skill-conflict.error.ts";
import { SkillInUseError } from "../../../src/features/skills/domain/errors/skill-in-use.error.ts";
import { SkillNameTakenError } from "../../../src/features/skills/domain/errors/skill-name-taken.error.ts";
import { SkillNotFoundError } from "../../../src/features/skills/domain/errors/skill-not-found.error.ts";
import { SkillRefusedError } from "../../../src/features/skills/domain/errors/skill-refused.error.ts";
import {
  Skill,
  type SkillContent,
} from "../../../src/features/skills/domain/model/skill.ts";
import { SKILL_TAGS } from "../../../src/features/skills/domain/model/skill-tag.ts";
import {
  isDraft,
  type SkillAuthor,
  type SkillDecision,
} from "../../../src/features/skills/domain/model/skill-version.ts";

const human: SkillAuthor = { kind: "human", id: "owner", task: null };
const at = "2027-01-02T00:00:00.000Z";
const fields = { id: "s1", name: "vitest", scope: "global" };

function content(hash: string, why = "because"): SkillContent {
  return {
    description: "Writes tests",
    files: [{ path: "SKILL.md", text: hash }],
    contentHash: hash,
    by: human,
    why,
    tainted: false,
    at,
  };
}

type State = { skill: Skill; decisions: readonly SkillDecision[] };

function made(publish = true): State {
  const { skill, decision } = Skill.create(fields, content("h1"), publish);
  return { skill, decisions: decision ? [decision] : [] };
}

function grown(state: State, publish: boolean): State {
  const { skill, decisions } = state;
  const basedOn = skill.latestVersion;
  const next = Skill.nextVersion(skill, content(`h${basedOn + 1}`), {
    basedOn,
    publish,
    decisions,
  });
  return {
    skill: next.skill,
    decisions: next.decision ? [...decisions, next.decision] : decisions,
  };
}

function decided(
  state: State,
  version: number,
  kind: SkillDecision["kind"],
): State {
  const change = { version, kind, by: human, at };
  const next = Skill.decide(state.skill, change, state.decisions);
  return { skill: next.skill, decisions: [...state.decisions, next.decision] };
}

describe("SKILL_TAGS", () => {
  it("lists the fixed tags", () => {
    expect(SKILL_TAGS).toEqual([
      "testing",
      "ui",
      "review",
      "evals",
      "ml",
      "planning",
      "research",
      "ops",
      "onboarding",
      "architecture",
      "writing",
    ]);
  });
});

describe("isDraft", () => {
  it("is true only for a version that no decision names", () => {
    expect(isDraft(2, [{ version: 1 }])).toBe(true);
    expect(isDraft(1, [{ version: 1 }])).toBe(false);
  });
});

describe("Skill.create", () => {
  const skill = {
    ...fields,
    tags: [],
    status: "active",
    latestVersion: 1,
    publishedVersion: 1,
    seedHash: null,
    rev: 1,
  };
  const version = {
    ...content("h1"),
    skillId: "s1",
    version: 1,
    basedOn: null,
  };

  it("makes a published skill at version 1", () => {
    expect(Skill.create(fields, content("h1"), true)).toEqual({
      skill,
      version,
      decision: {
        skillId: "s1",
        seq: 1,
        version: 1,
        kind: "published",
        by: human,
        at,
      },
    });
  });

  it("makes a draft with no pointer and no decision", () => {
    const result = Skill.create(fields, content("h1"), false);
    expect(result).toEqual({
      skill: { ...skill, publishedVersion: null },
      version,
    });
    expect(result).not.toHaveProperty("decision");
  });

  it("keeps the seed hash it is given", () => {
    const input = { ...fields, seedHash: "h1" };
    expect(Skill.create(input, content("h1"), true).skill.seedHash).toBe("h1");
  });

  it("deduplicates and orders the tags", () => {
    const input = { ...fields, tags: ["writing", "ui", "writing", "testing"] };
    const result = Skill.create(input, content("h1"), true);
    expect(result.skill.tags).toEqual(["testing", "ui", "writing"]);
  });

  it.each([
    ["a malformed scope", { scope: "team:x" }],
    ["an unknown tag", { tags: ["cooking"] }],
  ])("refuses %s", (_name, extra) => {
    expect(() =>
      Skill.create({ ...fields, ...extra }, content("h1"), true),
    ).toThrow(SkillRefusedError);
  });
});

describe("Skill.nextVersion", () => {
  const options = { basedOn: 1, publish: true };

  it("publishes the next version with the next decision", () => {
    const { skill, decisions } = made();
    const result = Skill.nextVersion(skill, content("h2"), {
      ...options,
      decisions,
    });
    expect(result.skill).toEqual({
      ...skill,
      latestVersion: 2,
      publishedVersion: 2,
      rev: 2,
    });
    expect(result.version).toEqual({
      ...content("h2"),
      skillId: "s1",
      version: 2,
      basedOn: 1,
    });
    expect(result.decision).toEqual({
      skillId: "s1",
      seq: 2,
      version: 2,
      kind: "published",
      by: human,
      at,
    });
  });

  it("leaves the pointer for a draft", () => {
    const { skill, decisions } = made();
    const result = Skill.nextVersion(skill, content("h2"), {
      basedOn: 1,
      publish: false,
      decisions,
    });
    expect(result.skill).toEqual({ ...skill, latestVersion: 2, rev: 2 });
    expect(result).not.toHaveProperty("decision");
  });

  it("replaces the seed hash when given and keeps it otherwise", () => {
    const { skill, decisions } = made();
    const given = Skill.nextVersion(skill, content("h2"), {
      ...options,
      decisions,
      seedHash: "h2",
    });
    expect(given.skill.seedHash).toBe("h2");
    const kept = Skill.nextVersion(given.skill, content("h3"), {
      basedOn: 2,
      publish: false,
      decisions,
    });
    expect(kept.skill.seedHash).toBe("h2");
  });

  it("keeps an archived skill archived", () => {
    const { skill, decisions } = made();
    const archived = Skill.archive(skill, []);
    const result = Skill.nextVersion(archived, content("h2"), {
      ...options,
      decisions,
    });
    expect(result.skill).toMatchObject({
      status: "archived",
      latestVersion: 2,
    });
  });

  it("refuses an old base and names the latest version", () => {
    const { skill, decisions } = grown(made(), true);
    const write = () =>
      Skill.nextVersion(skill, content("h3"), { ...options, decisions });
    expect(write).toThrow(SkillConflictError);
    expect(write).toThrow(/version 2/);
  });

  it("refuses a blank why", () => {
    const { skill, decisions } = made();
    expect(() =>
      Skill.nextVersion(skill, content("h2", "  "), { ...options, decisions }),
    ).toThrow(SkillRefusedError);
  });
});

describe("Skill.decide", () => {
  it("rolls back to an older version without making a draft", () => {
    const three = grown(grown(made(), true), true);
    const result = decided(three, 2, "published");
    expect(result.skill).toEqual({
      ...three.skill,
      publishedVersion: 2,
      rev: 4,
    });
    expect(result.decisions.at(-1)).toEqual({
      skillId: "s1",
      seq: 4,
      version: 2,
      kind: "published",
      by: human,
      at,
    });
    expect(isDraft(3, result.decisions)).toBe(false);
  });

  it("publishes a draft", () => {
    const result = decided(grown(made(), false), 2, "published");
    expect(result.skill.publishedVersion).toBe(2);
  });

  it("rejects a draft and leaves the pointer", () => {
    const draft = grown(made(), false);
    const result = decided(draft, 2, "rejected");
    expect(result.skill).toEqual({ ...draft.skill, rev: 3 });
    expect(result.decisions.at(-1)).toMatchObject({
      seq: 2,
      version: 2,
      kind: "rejected",
    });
  });

  it("refuses to publish a rejected version", () => {
    const rejected = decided(grown(made(), false), 2, "rejected");
    expect(() => decided(rejected, 2, "published")).toThrow(SkillRefusedError);
  });

  it("refuses to reject a version that is not a draft", () => {
    expect(() => decided(made(), 1, "rejected")).toThrow(SkillRefusedError);
  });

  it.each([0, 2])("does not find version %i", (version) => {
    expect(() => decided(made(), version, "published")).toThrow(
      SkillNotFoundError,
    );
  });
});

describe("Skill.archive", () => {
  it("archives a skill that no agent lists", () => {
    const { skill } = made();
    expect(Skill.archive(skill, [])).toEqual({
      ...skill,
      status: "archived",
      rev: 2,
    });
  });

  it("refuses while agents list it and names them", () => {
    const write = () => Skill.archive(made().skill, ["builder", "reviewer"]);
    expect(write).toThrow(SkillInUseError);
    expect(write).toThrow(/builder.*reviewer/);
  });
});

describe("Skill.restore", () => {
  it("makes an archived skill active", () => {
    const { skill } = made();
    const archived = Skill.archive(skill, []);
    expect(Skill.restore(archived)).toEqual({ ...skill, rev: 3 });
  });
});

describe("Skill.tag", () => {
  it("replaces the tags", () => {
    const skill = Skill.tag(made().skill, ["ui"]);
    expect(Skill.tag(skill, ["ops"])).toEqual({
      ...skill,
      tags: ["ops"],
      rev: 3,
    });
  });

  it("refuses an unknown tag", () => {
    expect(() => Skill.tag(made().skill, ["cooking"])).toThrow(
      SkillRefusedError,
    );
  });
});

describe("Skill.seen", () => {
  it("changes only the seed hash and the rev", () => {
    const { skill } = made();
    expect(Skill.seen(skill, "h9")).toEqual({
      ...skill,
      seedHash: "h9",
      rev: 2,
    });
  });
});

describe("Skill functions", () => {
  it("do not mutate the skill they are given", () => {
    const { skill, decisions } = grown(made(), false);
    const copy = structuredClone(skill);
    const change = { version: 2, kind: "published" as const, by: human, at };
    Skill.nextVersion(skill, content("h3"), {
      basedOn: 2,
      publish: true,
      decisions,
      seedHash: "h3",
    });
    Skill.decide(skill, change, decisions);
    Skill.archive(skill, []);
    Skill.restore(skill);
    Skill.tag(skill, ["ui"]);
    Skill.seen(skill, "h9");
    expect(skill).toEqual(copy);
  });
});

describe("skill errors", () => {
  const problems = [
    { at: "name", problem: "bad" },
    { at: "tags", problem: "unknown" },
  ];

  it.each<[string, DomainError, string, RegExp]>([
    [
      "SkillRefusedError",
      new SkillRefusedError(problems),
      "invalid",
      /^name: bad\ntags: unknown$/,
    ],
    [
      "SkillNotFoundError",
      new SkillNotFoundError("no skill s9"),
      "not_found",
      /no skill s9/,
    ],
    [
      "SkillNameTakenError",
      new SkillNameTakenError("vitest", "project:p1"),
      "conflict",
      /vitest.*project:p1/,
    ],
    [
      "SkillConflictError",
      new SkillConflictError("vitest", 2),
      "conflict",
      /version 2/,
    ],
    [
      "SkillInUseError",
      new SkillInUseError("vitest", ["builder", "reviewer"]),
      "conflict",
      /builder.*reviewer/,
    ],
  ])("%s has its name, kind and message", (name, error, kind, message) => {
    expect(error.name).toBe(name);
    expect(error.kind).toBe(kind);
    expect(error.message).toMatch(message);
  });

  it("keeps the problems and the agents", () => {
    expect(new SkillRefusedError(problems).problems).toEqual(problems);
    expect(new SkillInUseError("vitest", ["builder"]).agents).toEqual([
      "builder",
    ]);
  });
});
