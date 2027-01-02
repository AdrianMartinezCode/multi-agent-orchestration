// What only the SQLite store of skills does: its tables refuse to lose or
// rewrite rows, each text is stored once, and an old database gets them.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { SqliteSkillRepository } from "../../../src/features/skills/adapters/out/sqlite/sqlite-skill.repository.ts";
import { Skill } from "../../../src/features/skills/domain/model/skill.ts";
import type { SkillFile } from "../../../src/features/skills/domain/model/skill-version.ts";
import { seedTask } from "../../support/seed-task.ts";

let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "skills-test-"));
  path = join(dir, "agents.db");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const content = (files: readonly SkillFile[], why = "First version.") => ({
  description: "Reviews a change.",
  files,
  contentHash: "hash",
  by: { kind: "human" as const, id: "adrian", task: null },
  why,
  tainted: false,
  at: "2027-01-02T00:00:00.000Z",
});

const oneFile = [{ path: "SKILL.md", text: "# Review" }];

const created = (id: string, name: string, files: readonly SkillFile[]) =>
  Skill.create({ id, name, scope: "global" }, content(files), true);

describe("the tables of skills", () => {
  let db: ReturnType<typeof openDatabase>;
  let repo: SqliteSkillRepository;

  beforeEach(() => {
    db = openDatabase(path);
    repo = new SqliteSkillRepository(db);
  });

  afterEach(() => {
    db.close();
  });

  const add = (id = "s1", name = "review", files = oneFile) => {
    const write = created(id, name, files);
    repo.add(write.skill, write.version, write.decision);
    return write;
  };

  const run = (sql: string) => () => db.prepare(sql).run();
  const rows = (table: string) => db.prepare(`SELECT * FROM ${table}`).all();
  const columns = (table: string) =>
    (db.pragma(`table_info(${table})`) as { name: string }[]).map(
      (c) => c.name,
    );

  it.each([
    "skills",
    "skill_versions",
    "skill_texts",
    "skill_decisions",
    "skill_store_state",
  ])("refuse a delete from %s", (table) => {
    add();
    const before = rows(table);
    expect(before).toHaveLength(1);
    expect(run(`DELETE FROM ${table}`)).toThrow();
    expect(rows(table)).toEqual(before);
  });

  it.each(["skill_versions", "skill_texts", "skill_decisions"])(
    "refuse an update of %s",
    (table) => {
      add();
      const before = rows(table);
      expect(before).toHaveLength(1);
      const [column] = columns(table);
      expect(run(`UPDATE ${table} SET "${column}" = "${column}"`)).toThrow();
      expect(rows(table)).toEqual(before);
    },
  );

  it.each(["skill_versions", "skill_texts", "skill_decisions"])(
    "refuse a replacement in %s",
    (table) => {
      add();
      const before = rows(table);
      expect(before).toHaveLength(1);
      expect(
        run(`INSERT OR REPLACE INTO ${table} SELECT * FROM ${table}`),
      ).toThrow();
      expect(rows(table)).toEqual(before);
    },
  );

  it("keeps one row of state, with id 1", () => {
    add();
    expect(rows("skill_store_state")).toEqual([
      expect.objectContaining({ id: 1 }),
    ]);
  });

  const many: SkillFile[] = [
    { path: "SKILL.md", text: "# Review" },
    ...Array.from({ length: 54 }, (_, i) => ({
      path: `references/f${String(i).padStart(2, "0")}.md`,
      text: `text ${i}`,
    })),
  ];

  it("store each text once, by its hash", () => {
    const first = add("s1", "review", many);
    expect(columns("skill_texts")).toEqual(["sha256", "text"]);
    expect(rows("skill_texts")).toHaveLength(55);

    const files = many.map((f) =>
      f.path === "references/f30.md" ? { ...f, text: "changed" } : f,
    );
    const next = Skill.nextVersion(first.skill, content(files, "Better."), {
      basedOn: 1,
      publish: true,
      decisions: repo.decisions("s1"),
    });
    repo.addVersion(first.skill, next.skill, next.version, next.decision);
    expect(rows("skill_texts")).toHaveLength(56);

    add("s2", "other", many);
    expect(rows("skill_texts")).toHaveLength(56);
  });

  it("are not read for texts by list and versions", () => {
    const { skill } = add();
    const versions = repo.versions("s1");
    db.pragma("foreign_keys = OFF");
    db.exec("DROP TABLE skill_texts");
    expect(repo.list()).toStrictEqual([
      { skill, description: "Reviews a change.", drafts: 0 },
    ]);
    expect(repo.versions("s1")).toStrictEqual(versions);
  });
});

describe("a database of version 34", () => {
  const TABLES = `('skills', 'skill_versions', 'skill_texts', 'skill_decisions', 'skill_store_state')`;
  const schema = (db: ReturnType<typeof openDatabase>) =>
    db
      .prepare(
        `SELECT type, name, sql FROM sqlite_master
         WHERE tbl_name IN ${TABLES} ORDER BY type, name`,
      )
      .all() as { type: string }[];
  const tasks = (db: ReturnType<typeof openDatabase>) =>
    db.prepare("SELECT * FROM tasks").all();

  it("gets the tables of skills of a fresh one and keeps its data", () => {
    const store = new SqliteDatabase(path);
    seedTask(store.tasks, {
      agent: "researcher",
      requestedBy: "external:term",
      input: "compare X and Y",
    });
    store.close();

    const old = openDatabase(path);
    const fresh = schema(old);
    expect(fresh.filter((row) => row.type === "table")).toHaveLength(5);
    const seeded = tasks(old);
    expect(seeded).toHaveLength(1);
    old.exec(`DROP TABLE skill_decisions;
      DROP TABLE skill_versions;
      DROP TABLE skill_texts;
      DROP TABLE skill_store_state;
      DROP TABLE skills;`);
    old.pragma("user_version = 34");
    old.close();

    const db = openDatabase(path);
    expect(schema(db)).toEqual(fresh);
    expect(db.pragma("user_version", { simple: true })).toBe(35);
    expect(tasks(db)).toEqual(seeded);
    expect(new SqliteSkillRepository(db).revision()).toBe(0);
    db.close();
  });
});
