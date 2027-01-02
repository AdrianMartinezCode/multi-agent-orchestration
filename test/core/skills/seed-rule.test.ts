import { describe, expect, it } from "vitest";
import { seedStep } from "../../../src/features/skills/domain/model/seed-rule.ts";
import {
  Skill,
  type SkillContent,
} from "../../../src/features/skills/domain/model/skill.ts";
import {
  isDraft,
  type SkillDecision,
  type SkillVersion,
} from "../../../src/features/skills/domain/model/skill-version.ts";

const by = { kind: "human", id: "owner", task: null } as const;
const seedAuthor = { kind: "seed", id: "seed", task: null } as const;
const at = "2027-01-02T00:00:00.000Z";

function content(hash: string, author: SkillContent["by"] = by): SkillContent {
  return {
    description: "Writes tests",
    files: [{ path: "SKILL.md", text: hash }],
    contentHash: hash,
    by: author,
    why: "because",
    tainted: false,
    at,
  };
}

type Stored = {
  skill: Skill;
  versions: readonly SkillVersion[];
  decisions: readonly SkillDecision[];
};

function seeded(): Stored {
  const input = { id: "s1", name: "vitest", scope: "global", seedHash: "h1" };
  const first = content("h1", seedAuthor);
  const { skill, version, decision } = Skill.create(input, first, true);
  return { skill, versions: [version], decisions: decision ? [decision] : [] };
}

function added(
  stored: Stored,
  hash: string,
  publish: boolean,
  seedHash?: string,
): Stored {
  const { skill, versions, decisions } = stored;
  // A version that moves the seed hash is one the seed wrote.
  const author = seedHash === undefined ? by : seedAuthor;
  const next = Skill.nextVersion(skill, content(hash, author), {
    basedOn: skill.latestVersion,
    publish,
    decisions,
    ...(seedHash === undefined ? {} : { seedHash }),
  });
  return {
    skill: next.skill,
    versions: [...versions, next.version],
    decisions: next.decision ? [...decisions, next.decision] : decisions,
  };
}

function decided(
  stored: Stored,
  version: number,
  kind: SkillDecision["kind"],
): Stored {
  const change = { version, kind, by, at };
  const next = Skill.decide(stored.skill, change, stored.decisions);
  return {
    ...stored,
    skill: next.skill,
    decisions: [...stored.decisions, next.decision],
  };
}

const edited = () => added(seeded(), "edit", true);

describe("seedStep", () => {
  it("creates a skill the store does not have", () => {
    expect(seedStep(null, "h1")).toBe("create");
  });

  it("does nothing for a seed it has seen, even after an edit", () => {
    expect(seedStep(edited(), "h1")).toBe("nothing");
  });

  it("only marks a seed that equals the published version", () => {
    expect(seedStep(edited(), "edit")).toBe("mark");
  });

  it("publishes a changed seed over a skill that was never edited", () => {
    expect(seedStep(seeded(), "h2")).toBe("publish");
  });

  it.each(["h1", "h3"])(
    "drafts the seed %s over a human's edit that was marked",
    (hash) => {
      const stored = edited();
      const marked = { ...stored, skill: Skill.seen(stored.skill, "edit") };
      expect(seedStep(marked, hash)).toBe("draft");
    },
  );

  it("publishes a changed seed over versions the seed alone wrote", () => {
    expect(seedStep(added(seeded(), "h2", true, "h2"), "h3")).toBe("publish");
  });

  it.each<[string, () => Stored]>([
    ["was edited", edited],
    [
      "was rolled back",
      () => decided(added(seeded(), "h2", true, "h2"), 1, "published"),
    ],
    [
      "is archived",
      () => {
        const stored = seeded();
        return { ...stored, skill: Skill.archive(stored.skill, []) };
      },
    ],
    [
      "has a draft waiting",
      () => added(added(seeded(), "edit", false), "h1", true, "h1"),
    ],
    [
      "was never published",
      () => {
        const input = { id: "s1", name: "vitest", scope: "global" };
        const made = Skill.create(
          { ...input, seedHash: "h1" },
          content("h1"),
          false,
        );
        const stored = {
          skill: made.skill,
          versions: [made.version],
          decisions: [],
        };
        return decided(stored, 1, "rejected");
      },
    ],
  ])("drafts a changed seed when the skill %s", (_name, stored) => {
    expect(seedStep(stored(), "h3")).toBe("draft");
  });

  it("makes one draft only when run twice over an edited skill", () => {
    const stored = edited();
    expect(seedStep(stored, "h2")).toBe("draft");
    const synced = added(stored, "h2", false, "h2");
    expect(seedStep(synced, "h2")).toBe("nothing");
    const drafts = synced.versions.filter((v) =>
      isDraft(v.version, synced.decisions),
    );
    expect(drafts).toHaveLength(1);
    expect(synced.skill.publishedVersion).toBe(2);
  });
});
