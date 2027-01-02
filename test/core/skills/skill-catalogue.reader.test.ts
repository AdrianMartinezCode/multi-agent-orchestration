// The catalogue of published skills over the store: one snapshot in memory.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { specsSignature } from "../../../src/adapters/out/definitions/spec-cache.ts";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { SnapshotSkillCatalogueReader } from "../../../src/features/skills/adapters/out/core/snapshot-skill-catalogue.reader.ts";
import { SqliteSkillRepository } from "../../../src/features/skills/adapters/out/sqlite/sqlite-skill.repository.ts";
import { Skill } from "../../../src/features/skills/domain/model/skill.ts";
import { InMemorySkillRepository } from "../fakes/in-memory-skill.repository.ts";

const by = { kind: "human" as const, id: "adrian", task: null };
const at = "2027-01-02T00:00:00.000Z";

const content = (version: number) => ({
  description: `Version ${version}.`,
  files: [{ path: "SKILL.md", text: "# Review" }],
  contentHash: `hash-${version}`,
  by,
  why: "Better.",
  tainted: false,
  at,
});

const created = (publish = true) =>
  Skill.create(
    { id: "s1", name: "review", scope: "global" },
    content(1),
    publish,
  );

const found = (version: number) => ({
  skillId: "s1",
  name: "review",
  version,
  description: `Version ${version}.`,
  contentHash: `hash-${version}`,
});

const miss = (kind: "unavailable" | "absent" | "refused") => ({
  kind,
  problem: expect.any(String),
});

let store: InMemorySkillRepository;
let broken: { revision: boolean; published: boolean };
let publishedReads: number;
let warn: ReturnType<typeof vi.fn<(message: string) => void>>;
let reader: SnapshotSkillCatalogueReader;

beforeEach(() => {
  store = new InMemorySkillRepository();
  broken = { revision: false, published: false };
  publishedReads = 0;
  warn = vi.fn<(message: string) => void>();
  reader = new SnapshotSkillCatalogueReader(
    {
      revision: () => {
        if (broken.revision) throw new Error("disk gone");
        return store.revision();
      },
      published: () => {
        publishedReads++;
        if (broken.published) throw new Error("disk gone");
        return store.published();
      },
    },
    warn,
  );
});

const add = (write = created()) => {
  store.add(write.skill, write.version, write.decision);
  return write;
};

const addNext = (read: Skill, publish = true) => {
  const next = Skill.nextVersion(read, content(read.latestVersion + 1), {
    basedOn: read.latestVersion,
    publish,
    decisions: store.decisions(read.id),
  });
  store.addVersion(read, next.skill, next.version, next.decision);
  return next;
};

describe("SnapshotSkillCatalogueReader", () => {
  it("resolves the published versions of the store", () => {
    const second = addNext(add().skill);
    addNext(second.skill, false);
    expect(reader.resolve("review")).toStrictEqual(found(2));
    expect(reader.resolve("shared:review")).toStrictEqual(found(2));
    expect(reader.resolve("review@1")).toStrictEqual(found(1));
    expect(reader.resolve("review@3")).toStrictEqual(miss("refused"));
  });

  it("refuses a rejected version", () => {
    const draft = addNext(add().skill, false);
    const rejected = Skill.decide(
      draft.skill,
      { version: 2, kind: "rejected", by, at },
      store.decisions("s1"),
    );
    store.save(draft.skill, rejected.skill, rejected.decision);
    expect(reader.resolve("review@2")).toStrictEqual(miss("refused"));
  });

  it("has no skill for one with no published version, pinned or not", () => {
    add(created(false));
    expect(reader.resolve("review")).toStrictEqual(miss("absent"));
    expect(reader.resolve("review@1")).toStrictEqual(miss("absent"));
  });

  it("gives the revision of the store as its revision", () => {
    expect(reader.revision()).toBe("0");
    add();
    expect(reader.revision()).toBe("1");
  });

  it("reads the versions once while the store does not change", () => {
    add();
    for (let i = 0; i < 100; i++) {
      reader.resolve("review");
      reader.revision();
    }
    expect(publishedReads).toBe(1);
  });

  it("reads the versions again after a write, and answers from them", () => {
    const first = add();
    expect(reader.resolve("review")).toStrictEqual(found(1));
    addNext(first.skill);
    expect(reader.resolve("review")).toStrictEqual(found(2));
    expect(reader.resolve("review")).toStrictEqual(found(2));
    expect(publishedReads).toBe(2);
  });

  it.each(["revision", "published"] as const)(
    "answers from the last good snapshot when %s() throws",
    (read) => {
      const first = add();
      expect(reader.resolve("review")).toStrictEqual(found(1));
      addNext(first.skill);
      broken[read] = true;
      expect(reader.resolve("review")).toStrictEqual(found(1));
      expect(reader.revision()).toBe("1");
    },
  );

  it.each(["revision", "published"] as const)(
    "is unavailable when %s() throws before any good read",
    (read) => {
      add();
      broken[read] = true;
      expect(reader.revision()).toBe("unavailable");
      expect(reader.resolve("review")).toStrictEqual(miss("unavailable"));
    },
  );

  it.each(["revision", "published"] as const)(
    "warns once while %s() keeps failing",
    (read) => {
      add();
      broken[read] = true;
      reader.resolve("review");
      reader.revision();
      reader.resolve("review");
      expect(warn).toHaveBeenCalledTimes(1);
    },
  );

  it("picks up a recovery on the next call", () => {
    add();
    broken.published = true;
    expect(reader.revision()).toBe("unavailable");
    broken.published = false;
    expect(reader.resolve("review")).toStrictEqual(found(1));
    expect(reader.revision()).toBe("1");
  });

  it("warns again when reads fail after a recovery", () => {
    add();
    reader.resolve("review");
    broken.revision = true;
    reader.resolve("review");
    broken.revision = false;
    reader.resolve("review");
    broken.revision = true;
    reader.resolve("review");
    reader.resolve("review");
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("gives its revision in under 5% of the time of a specs signature", () => {
    const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
    const dir = mkdtempSync(join(tmpdir(), "skill-catalogue-"));
    const db = openDatabase(join(dir, "agents.db"));
    try {
      const repo = new SqliteSkillRepository(db);
      const { skill, version, decision } = created();
      repo.add(skill, version, decision);
      const stored = new SnapshotSkillCatalogueReader(repo, warn);
      expect(stored.resolve("review")).toStrictEqual(found(1));

      const average = (runs: number, run: () => void) => {
        const start = performance.now();
        for (let i = 0; i < runs; i++) run();
        return (performance.now() - start) / runs;
      };
      const signature = average(20, () => {
        specsSignature(join(repoRoot, "agents"), []);
      });
      const revision = average(2000, () => {
        stored.revision();
      });
      console.log(`specsSignature ${signature} ms, revision() ${revision} ms`);

      expect(stored.revision()).toBe("1");
      expect(revision).toBeLessThan(signature * 0.05);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
