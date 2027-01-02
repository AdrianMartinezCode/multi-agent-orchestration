// The contract of `SkillRepository`, for the in-memory fake and for SQLite.

import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { DomainError } from "../../../src/core/shared/domain.error.ts";
import { SqliteSkillRepository } from "../../../src/features/skills/adapters/out/sqlite/sqlite-skill.repository.ts";
import { SkillConflictError } from "../../../src/features/skills/domain/errors/skill-conflict.error.ts";
import { SkillNameTakenError } from "../../../src/features/skills/domain/errors/skill-name-taken.error.ts";
import {
  type NewSkill,
  Skill,
  type SkillContent,
  type SkillVersionWrite,
} from "../../../src/features/skills/domain/model/skill.ts";
import type { SkillFilter } from "../../../src/features/skills/domain/model/skill-summary.ts";
import type {
  SkillAuthor,
  SkillFile,
} from "../../../src/features/skills/domain/model/skill-version.ts";
import type { SkillRepository } from "../../../src/features/skills/ports/out/skill.repository.ts";
import { InMemorySkillRepository } from "../fakes/in-memory-skill.repository.ts";

type Store = { repo: SkillRepository; close: () => void };

const stores: [string, () => Store][] = [
  [
    "InMemorySkillRepository",
    () => ({ repo: new InMemorySkillRepository(), close: () => {} }),
  ],
  [
    "SqliteSkillRepository",
    () => {
      const db = openDatabase(":memory:");
      return {
        repo: new SqliteSkillRepository(db),
        close: () => db.close(),
      };
    },
  ],
];

const human: SkillAuthor = { kind: "human", id: "adrian", task: null };
const agent: SkillAuthor = { kind: "agent", id: "builder", task: "t_1" };
const AT = "2027-01-02T00:00:00.000Z";

const content = (change: Partial<SkillContent> = {}): SkillContent => ({
  description: "Reviews a change.",
  files: [{ path: "SKILL.md", text: "# Review" }],
  contentHash: "hash-1",
  by: human,
  why: "First version.",
  tainted: false,
  at: AT,
  ...change,
});

const created = (
  fields: Partial<NewSkill> = {},
  publish = true,
  change: Partial<SkillContent> = {},
) =>
  Skill.create(
    { id: "s1", name: "review", scope: "global", ...fields },
    content(change),
    publish,
  );

describe.each(stores)("%s", (_, open) => {
  let store: Store;
  let repo: SkillRepository;

  beforeEach(() => {
    store = open();
    repo = store.repo;
  });

  afterEach(() => {
    store.close();
  });

  const add = (write: SkillVersionWrite = created()) => {
    repo.add(write.skill, write.version, write.decision);
    return write;
  };

  const versionAfter = (
    skill: Skill,
    publish = true,
    change: Partial<SkillContent> = {},
  ) =>
    Skill.nextVersion(
      skill,
      content({ why: "Better.", contentHash: "hash-2", ...change }),
      {
        basedOn: skill.latestVersion,
        publish,
        decisions: repo.decisions(skill.id),
      },
    );

  const addNext = (
    read: Skill,
    publish = true,
    change: Partial<SkillContent> = {},
  ) => {
    const next = versionAfter(read, publish, change);
    repo.addVersion(read, next.skill, next.version, next.decision);
    return next;
  };

  const verdict = (
    read: Skill,
    version: number,
    kind: "published" | "rejected",
  ) => {
    const write = Skill.decide(
      read,
      { version, kind, by: human, at: AT },
      repo.decisions(read.id),
    );
    repo.save(read, write.skill, write.decision);
    return write;
  };

  /** All the store holds of one skill. */
  const held = (id = "s1") => {
    const versions = repo.versions(id);
    return {
      skill: repo.get(id),
      versions,
      texts: versions.map((v) => repo.version(id, v.version)),
      decisions: repo.decisions(id),
      revision: repo.revision(),
    };
  };

  const thrownBy = (write: () => void): unknown => {
    try {
      write();
    } catch (error) {
      return error;
    }
    return undefined;
  };

  describe("add and read", () => {
    it("reads a published skill back as it was stored", () => {
      const { skill, version, decision } = add();
      expect(repo.get("s1")).toStrictEqual(skill);
      expect(repo.version("s1", 1)).toStrictEqual(version);
      expect(repo.decisions("s1")).toStrictEqual([decision]);
      expect(repo.versions("s1")).toHaveLength(1);
    });

    it("stores no decision for a draft", () => {
      const { skill, version } = add(created({}, false));
      expect(repo.get("s1")).toStrictEqual(skill);
      expect(repo.version("s1", 1)).toStrictEqual(version);
      expect(repo.decisions("s1")).toStrictEqual([]);
    });

    it.each([
      ["a human with no task", { by: human }],
      ["an agent on a task", { by: agent }],
      ["a seed", { by: { kind: "seed", id: "maorch", task: null } }],
      ["a plugin", { by: { kind: "plugin", id: "x", task: null } }],
      ["an external", { by: { kind: "external", id: "term", task: "t_2" } }],
      ["a tainted writer", { tainted: true }],
      ["a reason", { why: 'Because "it\'s" needed\nnow.' }],
    ] as const)("keeps the version and decision of %s", (_, change) => {
      const { version, decision } = add(created({}, true, change));
      expect(repo.version("s1", 1)).toStrictEqual(version);
      expect(repo.decisions("s1")).toStrictEqual([decision]);
    });

    it.each([
      ["no seed hash", {}],
      ["a seed hash", { seedHash: "seed-1" }],
      ["tags", { tags: ["testing", "review"] }],
      ["a project scope", { scope: "project:p1" }],
    ] as const)("keeps a skill with %s", (_, fields) => {
      const { skill } = add(created(fields));
      expect(repo.get("s1")).toStrictEqual(skill);
    });

    it("keeps the version a next one is based on", () => {
      const first = add();
      const next = addNext(first.skill);
      expect(repo.version("s1", 1)).toStrictEqual(first.version);
      expect(repo.version("s1", 2)).toStrictEqual(next.version);
      expect(repo.version("s1", 2)?.basedOn).toBe(1);
      expect(repo.get("s1")).toStrictEqual(next.skill);
      expect(repo.decisions("s1")).toStrictEqual([
        first.decision,
        next.decision,
      ]);
    });

    it("gives the files of a version sorted by path in code unit order", () => {
      const files: SkillFile[] = [
        { path: "references/x.md", text: "x" },
        { path: "a.md", text: "a" },
        { path: "SKILL.md", text: "# Review" },
      ];
      add(created({}, true, { files }));
      const sorted = ["SKILL.md", "a.md", "references/x.md"];
      expect(repo.version("s1", 1)?.files.map((f) => f.path)).toStrictEqual(
        sorted,
      );
      expect(repo.versions("s1")[0]?.files.map((f) => f.path)).toStrictEqual(
        sorted,
      );
    });

    it("reads back both versions of a skill of 55 files with one changed", () => {
      const files: SkillFile[] = [
        { path: "SKILL.md", text: "# Review" },
        ...Array.from({ length: 54 }, (_, i) => ({
          path: `references/f${String(i).padStart(2, "0")}.md`,
          text: `text ${i}`,
        })),
      ];
      const first = add(created({}, true, { files }));
      const changed = files.map((f) =>
        f.path === "references/f30.md" ? { ...f, text: "changed" } : f,
      );
      const next = addNext(first.skill, true, { files: changed });
      expect(repo.version("s1", 1)).toStrictEqual(first.version);
      expect(repo.version("s1", 2)).toStrictEqual(next.version);
    });

    it("returns null for an unknown id or version", () => {
      add();
      expect(repo.get("nope")).toBeNull();
      expect(repo.version("nope", 1)).toBeNull();
      expect(repo.version("s1", 2)).toBeNull();
    });

    it("lists the versions in order, with hashes and sizes and no texts", () => {
      const text = "# Revisión — ñandú 🦙";
      const first = add(
        created({}, true, { files: [{ path: "SKILL.md", text }] }),
      );
      const next = addNext(first.skill, false, {
        files: [{ path: "SKILL.md", text }],
        by: agent,
        tainted: true,
      });
      const file = {
        path: "SKILL.md",
        sha256: createHash("sha256").update(text, "utf8").digest("hex"),
        bytes: Buffer.byteLength(text, "utf8"),
      };
      expect(repo.versions("s1")).toStrictEqual([
        { ...first.version, files: [file] },
        { ...next.version, files: [file] },
      ]);
    });
  });

  describe("save", () => {
    it("publishes an older version with its decision", () => {
      const first = add();
      const second = addNext(first.skill);
      const back = verdict(second.skill, 1, "published");
      expect(repo.get("s1")).toStrictEqual(back.skill);
      expect(repo.decisions("s1")).toStrictEqual([
        first.decision,
        second.decision,
        back.decision,
      ]);
    });

    it("rejects a draft with its decision", () => {
      const first = add();
      const draft = addNext(first.skill, false);
      const rejected = verdict(draft.skill, 2, "rejected");
      expect(repo.get("s1")).toStrictEqual(rejected.skill);
      expect(repo.decisions("s1")).toStrictEqual([
        first.decision,
        rejected.decision,
      ]);
    });

    it.each([
      ["tags", (s: Skill) => Skill.tag(s, ["ops"])],
      ["an archive", (s: Skill) => Skill.archive(s, [])],
      ["a seen seed", (s: Skill) => Skill.seen(s, "seed-2")],
    ])("stores %s without a decision or a version", (_, change) => {
      const { skill, decision } = add();
      const next = change(skill);
      repo.save(skill, next);
      expect(repo.get("s1")).toStrictEqual(next);
      expect(repo.decisions("s1")).toStrictEqual([decision]);
      expect(repo.versions("s1")).toHaveLength(1);
    });
  });

  describe("conflicts", () => {
    it("refuses the second save of two that read the same rev", () => {
      add();
      const one = repo.get("s1") as Skill;
      const two = repo.get("s1") as Skill;
      repo.save(one, Skill.tag(one, ["ops"]));
      const before = held();
      const late = Skill.decide(
        two,
        { version: 1, kind: "published", by: human, at: AT },
        repo.decisions("s1"),
      );
      const error = thrownBy(() => repo.save(two, late.skill, late.decision));
      expect(error).toBeInstanceOf(SkillConflictError);
      expect(error).toBeInstanceOf(DomainError);
      expect(held()).toStrictEqual(before);
    });

    it("refuses the second version of two writers that read the same rev", () => {
      add();
      const one = repo.get("s1") as Skill;
      const two = repo.get("s1") as Skill;
      addNext(one);
      const before = held();
      const late = versionAfter(two, true, { why: "Late." });
      const error = thrownBy(() =>
        repo.addVersion(two, late.skill, late.version, late.decision),
      );
      expect(error).toBeInstanceOf(SkillConflictError);
      expect(error).toBeInstanceOf(DomainError);
      expect(held()).toStrictEqual(before);
    });

    it("refuses a version made before another change of the skill", () => {
      const { skill } = add();
      repo.save(skill, Skill.tag(skill, ["ops"]));
      const before = held();
      const late = versionAfter(skill);
      expect(() =>
        repo.addVersion(skill, late.skill, late.version, late.decision),
      ).toThrow(SkillConflictError);
      expect(held()).toStrictEqual(before);
    });

    it("refuses a save of an unknown skill", () => {
      const { skill } = created();
      expect(() => repo.save(skill, Skill.tag(skill, ["ops"]))).toThrow(
        SkillConflictError,
      );
      expect(repo.get("s1")).toBeNull();
      expect(repo.revision()).toBe(0);
    });

    it("refuses a version of an unknown skill", () => {
      const { skill } = created();
      const next = Skill.nextVersion(skill, content({ why: "Better." }), {
        basedOn: 1,
        publish: true,
        decisions: [],
      });
      expect(() =>
        repo.addVersion(skill, next.skill, next.version, next.decision),
      ).toThrow(SkillConflictError);
      expect(held()).toStrictEqual({
        skill: null,
        versions: [],
        texts: [],
        decisions: [],
        revision: 0,
      });
    });
  });

  describe("names", () => {
    it.each(["active", "archived"])(
      "refuses a second skill with the name of an %s one in the scope",
      (status) => {
        const { skill } = add();
        if (status === "archived") repo.save(skill, Skill.archive(skill, []));
        const before = repo.revision();
        expect(() => add(created({ id: "s2" }))).toThrow(SkillNameTakenError);
        expect(held("s2")).toStrictEqual({
          skill: null,
          versions: [],
          texts: [],
          decisions: [],
          revision: before,
        });
      },
    );

    it.each([
      ["global", "project:p1", "active"],
      ["global", "project:p1", "archived"],
      ["project:p1", "global", "active"],
      ["project:p1", "global", "archived"],
    ])(
      "refuses the name of a %s skill to a %s one, the holder %s",
      (holder, scope, status) => {
        const { skill } = add(created({ scope: holder }));
        if (status === "archived") repo.save(skill, Skill.archive(skill, []));
        const before = repo.revision();

        const error = thrownBy(() => add(created({ id: "s2", scope })));

        expect(error).toBeInstanceOf(SkillNameTakenError);
        expect((error as Error).message).toContain(holder);
        expect(held("s2")).toStrictEqual({
          skill: null,
          versions: [],
          texts: [],
          decisions: [],
          revision: before,
        });
      },
    );

    it.each([
      ["global", "plugin:x"],
      ["project:a", "project:b"],
    ])("allows the same name in %s and %s", (first, second) => {
      add(created({ scope: first }));
      add(created({ id: "s2", scope: second }));
      expect(repo.findByName("review")).toHaveLength(2);
    });
  });

  describe("revision", () => {
    it("is 0 for an empty store", () => {
      expect(repo.revision()).toBe(0);
    });

    it("rises by 1 with each write that commits", () => {
      const first = add();
      expect(repo.revision()).toBe(1);
      const second = addNext(first.skill);
      expect(repo.revision()).toBe(2);
      const back = verdict(second.skill, 1, "published");
      expect(repo.revision()).toBe(3);
      repo.save(back.skill, Skill.tag(back.skill, ["ops"]));
      expect(repo.revision()).toBe(4);
    });

    it("stores nothing of a version whose number is already stored", () => {
      const { skill } = add();
      const before = held();
      const next = versionAfter(skill);
      expect(() =>
        repo.addVersion(
          skill,
          next.skill,
          {
            ...next.version,
            files: [{ path: "SKILL.md", text: "other" }],
            version: 1,
          },
          next.decision,
        ),
      ).toThrow();
      expect(held()).toStrictEqual(before);
    });
  });

  describe("findByName", () => {
    it("finds the skills of every scope, archived included, by scope", () => {
      const inProject = add(created({ id: "p", scope: "project:p1" }));
      const other = add(created({ id: "g", scope: "project:p2" }));
      const inPlugin = add(created({ id: "x", scope: "plugin:x" }));
      add(created({ id: "o", name: "other" }));
      const archived = Skill.archive(other.skill, []);
      repo.save(other.skill, archived);
      expect(repo.findByName("review")).toStrictEqual([
        inPlugin.skill,
        inProject.skill,
        archived,
      ]);
    });

    it("finds nothing for an unknown name", () => {
      add();
      expect(repo.findByName("nope")).toStrictEqual([]);
    });
  });

  describe("published", () => {
    const numbers = () =>
      repo.published().map((v) => `${v.name} ${v.scope} ${v.version}`);

    it("is empty for an empty store", () => {
      expect(repo.published()).toEqual([]);
    });

    it("gives every published version, without file texts", () => {
      const first = add(created({}, true, { description: "One." }));
      addNext(first.skill, true, { description: "Two." });
      const entry = {
        skillId: "s1",
        name: "review",
        scope: "global",
        status: "active",
        publishedVersion: 2,
      };
      expect(repo.published()).toEqual([
        { ...entry, version: 1, description: "One.", contentHash: "hash-1" },
        { ...entry, version: 2, description: "Two.", contentHash: "hash-2" },
      ]);
    });

    it("gives a version once after a rollback publishes it again", () => {
      const first = add();
      const second = addNext(first.skill);
      verdict(second.skill, 1, "published");
      expect(numbers()).toStrictEqual(["review global 1", "review global 2"]);
      expect(repo.published().map((v) => v.publishedVersion)).toStrictEqual([
        1, 1,
      ]);
    });

    it("leaves out drafts and rejected versions", () => {
      const first = add();
      const rejected = addNext(first.skill, false);
      const after = verdict(rejected.skill, 2, "rejected");
      addNext(after.skill, false);
      add(created({ id: "s2", name: "unpublished" }, false));
      expect(numbers()).toStrictEqual(["review global 1"]);
    });

    it("keeps the versions of an archived skill, as archived", () => {
      const { skill } = add();
      repo.save(skill, Skill.archive(skill, []));
      expect(repo.published().map((v) => v.status)).toStrictEqual(["archived"]);
    });

    it("orders by name, then scope, then version", () => {
      const plugin = add(created({ id: "d", name: "b", scope: "plugin:x" }));
      const global = add(created({ id: "c", name: "b" }));
      add(created({ id: "z", name: "a", scope: "plugin:x" }));
      addNext(plugin.skill);
      addNext(global.skill);
      expect(numbers()).toStrictEqual([
        "a plugin:x 1",
        "b global 1",
        "b global 2",
        "b plugin:x 1",
        "b plugin:x 2",
      ]);
    });
  });

  describe("lastChanges", () => {
    const LATER = "2027-02-01T00:00:00.000Z";
    const lastOfS1 = () => repo.lastChanges().get("s1");

    it("is empty for an empty store", () => {
      expect(repo.lastChanges()).toStrictEqual(new Map());
    });

    it("is the latest version's when a draft is newer than every decision", () => {
      const first = add();
      addNext(first.skill, false, { by: agent, at: LATER });
      expect(lastOfS1()).toStrictEqual({ by: agent, at: LATER });
    });

    it("is the latest decision's when made at or after that version", () => {
      const first = add(created({}, false, { by: agent }));
      expect(lastOfS1()).toStrictEqual({ by: agent, at: AT });
      verdict(first.skill, 1, "published");
      expect(lastOfS1()).toStrictEqual({ by: human, at: AT });
    });
  });

  describe("list", () => {
    it("is empty for an empty store", () => {
      expect(repo.list()).toStrictEqual([]);
    });

    it("gives the description of the published version and counts the drafts", () => {
      const first = add(created({}, true, { description: "Published." }));
      const second = addNext(first.skill, false, { description: "Draft 2." });
      const third = addNext(second.skill, false, { description: "Draft 3." });
      expect(repo.list()).toStrictEqual([
        { skill: third.skill, description: "Published.", drafts: 2 },
      ]);
    });

    it("has no description while nothing is published", () => {
      const { skill } = add(created({}, false));
      expect(repo.list()).toStrictEqual([
        { skill, description: null, drafts: 1 },
      ]);
    });

    it("does not count newer published versions as drafts after a rollback", () => {
      const first = add(created({}, true, { description: "Old." }));
      const second = addNext(first.skill, true, { description: "New." });
      const back = verdict(second.skill, 1, "published");
      expect(repo.list()).toStrictEqual([
        { skill: back.skill, description: "Old.", drafts: 0 },
      ]);
    });

    it("does not count a rejected version as a draft", () => {
      const first = add();
      const draft = addNext(first.skill, false);
      const rejected = verdict(draft.skill, 2, "rejected");
      expect(repo.list()).toStrictEqual([
        { skill: rejected.skill, description: "Reviews a change.", drafts: 0 },
      ]);
    });

    const names = (filter?: SkillFilter) =>
      repo.list(filter).map((s) => s.skill.id);

    it("orders by name, then scope", () => {
      add(created({ id: "d", name: "b" }));
      add(created({ id: "c", name: "a", scope: "project:p2" }));
      add(created({ id: "b", name: "a", scope: "plugin:x" }));
      add(created({ id: "x", name: "a", scope: "project:p1" }));
      expect(names()).toStrictEqual(["b", "x", "c", "d"]);
    });

    /** By name: archived, draft, plain, project. */
    const seed = () => {
      const archived = add(
        created({ id: "archived", name: "a", tags: ["ops"] }),
      );
      repo.save(archived.skill, Skill.archive(archived.skill, []));
      add(created({ id: "draft", name: "b", tags: ["testing"] }, false));
      add(created({ id: "plain", name: "c" }));
      add(
        created(
          {
            id: "project",
            name: "d",
            scope: "project:p1",
            tags: ["testing", "ui"],
          },
          false,
        ),
      );
    };

    it.each([
      ["scope", { scope: "project:p1" }, ["project"]],
      ["tag", { tag: "testing" }, ["draft", "project"]],
      ["status active", { status: "active" }, ["draft", "plain", "project"]],
      ["status archived", { status: "archived" }, ["archived"]],
      ["waiting drafts", { drafts: true }, ["draft", "project"]],
    ] as const)("filters by %s", (_, filter, expected) => {
      seed();
      expect(names(filter)).toStrictEqual(expected);
    });

    it("applies all the filters together", () => {
      seed();
      expect(
        names({
          scope: "global",
          tag: "testing",
          status: "active",
          drafts: true,
        }),
      ).toStrictEqual(["draft"]);
    });
  });
});
