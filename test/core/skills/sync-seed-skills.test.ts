// What a start does with the seed skills of the definitions folder
// (docs/plan/skill-store/s1-store.md, "Seed").

import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { FsSeedSkillReader } from "../../../src/features/skills/adapters/out/fs/fs-seed-skill.reader.ts";
import { SqliteSkillRepository } from "../../../src/features/skills/adapters/out/sqlite/sqlite-skill.repository.ts";
import { SyncSeedSkillsCommand } from "../../../src/features/skills/commands/sync-seed-skills/sync-seed-skills.command.ts";
import { SyncSeedSkillsUseCase } from "../../../src/features/skills/commands/sync-seed-skills/sync-seed-skills.use-case.ts";
import { SkillConflictError } from "../../../src/features/skills/domain/errors/skill-conflict.error.ts";
import { SkillNameTakenError } from "../../../src/features/skills/domain/errors/skill-name-taken.error.ts";
import type { Skill } from "../../../src/features/skills/domain/model/skill.ts";
import type { SkillTag } from "../../../src/features/skills/domain/model/skill-tag.ts";
import type {
  SkillDecision,
  SkillVersion,
} from "../../../src/features/skills/domain/model/skill-version.ts";
import type { SeedSkillReader } from "../../../src/features/skills/ports/out/seed-skill.reader.ts";
import type { SkillRepository } from "../../../src/features/skills/ports/out/skill.repository.ts";
import { FixedSeedSkillReader } from "../fakes/fixed-seed-skill.reader.ts";
import { InMemorySkillRepository } from "../fakes/in-memory-skill.repository.ts";
import {
  filesOf,
  gateway,
  human,
  NOW,
  world,
} from "./support/skill-use-cases.ts";

let made = 0;

const sync = (skills: SkillRepository, reader: SeedSkillReader) =>
  new SyncSeedSkillsUseCase(
    skills,
    reader,
    gateway,
    { uuid: () => `seed-${++made}` },
    { now: () => Date.parse(NOW) },
  ).execute(new SyncSeedSkillsCommand());

const seedOf = (name = "demo", description?: string, body?: string) => ({
  name,
  files: filesOf(name, description, body),
});

const hashOf = (seed: ReturnType<typeof seedOf>) =>
  gateway.read(seed.files).contentHash;

const tagsOf = (name: string, ...tags: SkillTag[]) => new Map([[name, tags]]);

const only = (skills: SkillRepository, name = "demo") => {
  const found = skills.findByName(name);
  expect(found).toHaveLength(1);
  return found[0] as Skill;
};

/** A store that has the seed skill `demo`. */
const seeded = () => {
  const store = world();
  const reader = new FixedSeedSkillReader({ skills: [seedOf()] });
  sync(store.skills, reader);
  return { ...store, reader };
};

describe("the seed rule, applied", () => {
  it("creates a new seed skill as a published global version 1", () => {
    const skills = new InMemorySkillRepository();
    const seed = seedOf();

    const done = sync(skills, new FixedSeedSkillReader({ skills: [seed] }));

    expect(done).toEqual({
      changes: [{ name: "demo", step: "create", version: 1 }],
      problems: [],
    });
    const skill = only(skills);
    expect(skill).toMatchObject({
      scope: "global",
      publishedVersion: 1,
      latestVersion: 1,
      seedHash: hashOf(seed),
    });
    const version = skills.version(skill.id, 1);
    expect(version).toMatchObject({
      by: { kind: "seed", id: "seed", task: null },
      tainted: false,
    });
    expect(version?.why).toContain("demo");
  });

  it("changes nothing for the same seed, also after an edit in the store", () => {
    const { skills, reader, change } = seeded();
    change({ by: human });
    const revision = skills.revision();

    expect(sync(skills, reader)).toEqual({ changes: [], problems: [] });
    expect(skills.revision()).toBe(revision);
  });

  it("publishes a changed seed over a skill that was never edited", () => {
    const { skills, reader } = seeded();
    const seed = seedOf("demo", undefined, "A new seed.");
    reader.seed = { skills: [seed] };

    const done = sync(skills, reader);

    expect(done.changes).toEqual([
      { name: "demo", step: "publish", version: 2 },
    ]);
    expect(only(skills)).toMatchObject({
      publishedVersion: 2,
      latestVersion: 2,
      seedHash: hashOf(seed),
    });
  });

  it("makes one draft of a changed seed over an edited skill", () => {
    const { skills, reader, change } = seeded();
    change({ by: human });
    const seed = seedOf("demo", undefined, "A new seed.");
    reader.seed = { skills: [seed] };

    const first = sync(skills, reader);
    const second = sync(skills, reader);

    expect(first.changes).toEqual([
      { name: "demo", step: "draft", version: 3 },
    ]);
    expect(second.changes).toEqual([]);
    expect(only(skills)).toMatchObject({
      publishedVersion: 2,
      latestVersion: 3,
      seedHash: hashOf(seed),
    });
  });

  it("only marks the seed hash when the published version is the seed", () => {
    const { skills, reader, change } = seeded();
    change({ by: human });
    const exported = seedOf("demo", undefined, "Do it better.");
    reader.seed = { skills: [exported] };

    const done = sync(skills, reader);

    expect(done.changes).toEqual([{ name: "demo", step: "mark", version: 2 }]);
    const skill = only(skills);
    expect(skill).toMatchObject({
      publishedVersion: 2,
      latestVersion: 2,
      seedHash: hashOf(exported),
    });
    expect(skills.versions(skill.id)).toHaveLength(2);
  });

  it.each([
    ["another seed text", "A new seed."],
    ["the original seed text", undefined],
  ])("drafts %s over a human's edit that was marked", (_, body) => {
    const { skills, reader, change } = seeded();
    change({ by: human });
    reader.seed = { skills: [seedOf("demo", undefined, "Do it better.")] };
    sync(skills, reader);
    reader.seed = { skills: [seedOf("demo", undefined, body)] };

    const done = sync(skills, reader);

    expect(done.changes).toEqual([{ name: "demo", step: "draft", version: 3 }]);
    expect(only(skills).publishedVersion).toBe(2);
  });

  it("drafts a new seed after a human put the first seed's text back", () => {
    const { skills, reader, change } = seeded();
    change({ by: human });
    reader.seed = { skills: [seedOf("demo", undefined, "Do it better.")] };
    sync(skills, reader);
    change({ by: human, basedOn: 2, files: filesOf("demo") });
    reader.seed = { skills: [seedOf()] };
    expect(sync(skills, reader).changes).toEqual([
      { name: "demo", step: "mark", version: 3 },
    ]);
    reader.seed = { skills: [seedOf("demo", undefined, "A new seed.")] };

    const done = sync(skills, reader);

    expect(done.changes).toEqual([{ name: "demo", step: "draft", version: 4 }]);
    expect(only(skills).publishedVersion).toBe(3);
  });

  it("publishes each new seed over a skill only the seed wrote", () => {
    const { skills, reader } = seeded();
    reader.seed = { skills: [seedOf("demo", undefined, "A second seed.")] };
    sync(skills, reader);
    reader.seed = { skills: [seedOf("demo", undefined, "A third seed.")] };

    const done = sync(skills, reader);

    expect(done.changes).toEqual([
      { name: "demo", step: "publish", version: 3 },
    ]);
    expect(only(skills).publishedVersion).toBe(3);
  });
});

describe("the problems of a seed", () => {
  it("reports every problem of a refused seed and stores the others", () => {
    const skills = new InMemorySkillRepository();
    const broken = {
      name: "broken",
      files: [{ path: "SKILL.md", text: "---\nname: other\n---\nBody.\n" }],
    };

    const done = sync(
      skills,
      new FixedSeedSkillReader({ skills: [broken, seedOf()] }),
    );

    expect(done.problems.map(({ name, at }) => ({ name, at }))).toEqual(
      expect.arrayContaining([
        { name: "broken", at: "name" },
        { name: "broken", at: "description" },
      ]),
    );
    expect(done.problems).toHaveLength(2);
    expect(done.changes.map((c) => c.name)).toEqual(["demo"]);
    expect(skills.findByName("broken")).toEqual([]);
  });

  it("stores a seed that only has a warning, and reports no problem", () => {
    const skills = new InMemorySkillRepository();

    const done = sync(
      skills,
      new FixedSeedSkillReader({ skills: [seedOf("alpha"), seedOf("beta")] }),
    );

    expect(done.problems).toEqual([]);
    expect(done.changes.map((c) => c.name)).toEqual(["alpha", "beta"]);
  });

  it("answers with the problems of the reader", () => {
    const skills = new InMemorySkillRepository();
    const problem = { at: "skills/tags.json", problem: "It is not a file." };

    const done = sync(
      skills,
      new FixedSeedSkillReader({ skills: [seedOf()], problems: [problem] }),
    );

    expect(done.problems).toEqual([expect.objectContaining(problem)]);
    expect(done.changes).toHaveLength(1);
  });
});

describe("the tags of the seed", () => {
  it("sets them on a new skill", () => {
    const skills = new InMemorySkillRepository();

    sync(
      skills,
      new FixedSeedSkillReader({
        skills: [seedOf()],
        tags: tagsOf("demo", "testing"),
      }),
    );

    expect(only(skills).tags).toEqual(["testing"]);
  });

  it("sets them on a stored skill without tags when nothing else changes", () => {
    const { skills, reader } = seeded();
    reader.seed = { skills: [seedOf()], tags: tagsOf("demo", "testing") };

    const done = sync(skills, reader);

    expect(done.changes).toEqual([
      expect.objectContaining({ name: "demo", step: "tag" }),
    ]);
    expect(only(skills).tags).toEqual(["testing"]);
  });

  it.each([
    ["the same seed", "Do the thing."],
    ["a changed seed", "A new seed."],
  ])("never replaces the tags of a skill, with %s", (_, body) => {
    const skills = new InMemorySkillRepository();
    const reader = new FixedSeedSkillReader({
      skills: [seedOf()],
      tags: tagsOf("demo", "testing"),
    });
    sync(skills, reader);
    reader.seed = {
      skills: [seedOf("demo", undefined, body)],
      tags: tagsOf("demo", "ui"),
    };

    const done = sync(skills, reader);

    expect(done.changes.filter((c) => c.step === "tag")).toEqual([]);
    expect(only(skills).tags).toEqual(["testing"]);
  });
});

/** A store whose writes of one skill fail, as after another writer. */
class FailingRepository extends InMemorySkillRepository {
  failure?: Error;

  override add(
    skill: Skill,
    first: SkillVersion,
    decision?: SkillDecision,
  ): void {
    this.failFor(skill);
    super.add(skill, first, decision);
  }

  override addVersion(
    read: Skill,
    next: Skill,
    version: SkillVersion,
    decision?: SkillDecision,
  ): void {
    this.failFor(read);
    super.addVersion(read, next, version, decision);
  }

  override save(read: Skill, next: Skill, decision?: SkillDecision): void {
    this.failFor(read);
    super.save(read, next, decision);
  }

  private failFor(skill: Skill): void {
    if (this.failure && skill.name === "alpha") throw this.failure;
  }
}

describe("a write that fails", () => {
  const both = (body?: string) => [
    seedOf("alpha", "Cuts a release.", body),
    seedOf("beta", "Reads the logs.", body),
  ];

  const expectOnlyBeta = (done: ReturnType<typeof sync>) => {
    expect(done.problems).toEqual([expect.objectContaining({ name: "alpha" })]);
    expect(done.changes.map((c) => c.name)).toEqual(["beta"]);
  };

  it.each([
    new SkillConflictError("alpha"),
    new SkillNameTakenError("alpha", "global"),
  ])("reports $constructor.name from adding a skill and goes on", (failure) => {
    const skills = new FailingRepository();
    skills.failure = failure;

    expectOnlyBeta(sync(skills, new FixedSeedSkillReader({ skills: both() })));
  });

  it.each([
    ["a new version", { skills: both("A new seed.") }],
    [
      "its tags",
      {
        skills: both(),
        tags: new Map<string, SkillTag[]>([
          ["alpha", ["ops"]],
          ["beta", ["ops"]],
        ]),
      },
    ],
  ])("reports a conflict on %s and goes on", (_, next) => {
    const skills = new FailingRepository();
    const reader = new FixedSeedSkillReader({ skills: both() });
    sync(skills, reader);
    skills.failure = new SkillConflictError("alpha");
    reader.seed = next;

    expectOnlyBeta(sync(skills, reader));
  });
});

describe("the seed skills of this repo", () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));

  const foldersIn = (path: string) => {
    try {
      return readdirSync(join(root, path), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
  };

  it("are all published by one sync, and a second sync changes nothing", () => {
    const names = [
      ...new Set(
        [
          "skills",
          "shared/skills",
          ...foldersIn("agents").map((id) => `agents/${id}/skills`),
        ].flatMap(foldersIn),
      ),
    ].sort();
    const dir = mkdtempSync(join(tmpdir(), "skills-seed-"));
    const db = openDatabase(join(dir, "agents.db"));
    try {
      const skills = new SqliteSkillRepository(db);
      const reader = new FsSeedSkillReader(root);

      const start = performance.now();
      const first = sync(skills, reader);
      const between = performance.now();
      const revision = skills.revision();
      const again = performance.now();
      const second = sync(skills, reader);
      const end = performance.now();
      console.info(
        `seed sync: first ${(between - start).toFixed(0)} ms, second ${(end - again).toFixed(0)} ms`,
      );

      expect(first.problems).toEqual([]);
      const stored = skills.list();
      expect(stored.map(({ skill }) => skill.name)).toEqual(names);
      expect(stored.filter(({ skill }) => !skill.publishedVersion)).toEqual([]);
      expect(skills.findByName("web-design-guidelines")).toHaveLength(1);
      expect(second).toEqual({ changes: [], problems: [] });
      expect(skills.revision()).toBe(revision);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
