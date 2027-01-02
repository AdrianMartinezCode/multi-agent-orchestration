// A start brings the seed skills into the store, and says what it changed
// (docs/plan/skill-store/s1-store.md, "Seed").

import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeModel } from "../../src/adapters/out/fake/fake-model.ts";
import { SqliteDatabase } from "../../src/adapters/out/sqlite/sqlite-database.ts";
import { syncSeedSkillsAtStart } from "../../src/features/skills/adapters/in/server/sync-seed-skills.ts";
import type {
  SeedSkillChange,
  SeedSkillSync,
} from "../../src/features/skills/ports/in/sync-seed-skills.port.ts";
import { startStack } from "../../src/main/stack.ts";
import { RULES_DIR } from "../prolog.ts";
import { skillDefinitions } from "../support/skill-definitions.ts";

const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

/** What was printed, one string per call; nothing reaches the terminal. */
const output = () => {
  const lines = { log: [] as string[], warn: [] as string[] };
  for (const level of ["log", "warn"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      lines[level].push(args.join(" "));
    });
  }
  return lines;
};

/** A fresh definitions folder and database, and one start of the server over them. */
const server = () => {
  const root = skillDefinitions();
  roots.push(root);
  const store = new SqliteDatabase(join(root, "db.sqlite"));
  const start = async () => {
    const stack = await startStack({
      agentsDir: join(root, "agents"),
      rulesDir: RULES_DIR,
      port: 0,
      store,
      models: { get: () => new FakeModel([]) },
    });
    await stack.close();
  };
  return { store, start };
};

describe("a start", () => {
  it("fills a fresh store with the seed skills of the definitions folder", async () => {
    const { store, start } = server();
    output();

    await start();

    expect(store.skills).toBeDefined();
    const stored = store.skills.list().map(({ skill }) => skill);
    expect(stored.map((s) => s.name).sort()).toEqual([
      "release",
      "tdd",
      "vitest",
    ]);
    expect(stored.map((s) => s.publishedVersion)).toEqual([1, 1, 1]);
  });

  it("writes and logs nothing about skills the second time", async () => {
    const { store, start } = server();
    const lines = output();
    await start();
    expect(store.skills).toBeDefined();
    const revision = store.skills.revision();
    lines.log.length = 0;
    lines.warn.length = 0;

    await start();

    expect(store.skills.revision()).toBe(revision);
    expect(
      [...lines.log, ...lines.warn].filter((l) => l.includes("seed skills:")),
    ).toEqual([]);
  });
});

const created = (...names: string[]): SeedSkillChange[] =>
  names.map((name) => ({ name, step: "create", version: 1 }));

/** The lines of one sync that answers `done`. */
const linesOf = (done: Partial<SeedSkillSync>) => {
  const lines = output();
  syncSeedSkillsAtStart({
    execute: () => ({ changes: [], problems: [], ...done }),
  });
  return lines;
};

describe("the log of the seed sync", () => {
  it("is empty without a change or a problem", () => {
    expect(linesOf({})).toEqual({ log: [], warn: [] });
  });

  it.each([
    ["an error", new Error("disk is full")],
    ["null", null],
    ["a string", "disk is full"],
  ])("warns once and does not throw when the sync throws %s", (_, thrown) => {
    const lines = output();

    expect(() =>
      syncSeedSkillsAtStart({
        execute: () => {
          throw thrown;
        },
      }),
    ).not.toThrow();

    expect(lines.log).toEqual([]);
    expect(lines.warn).toEqual([
      expect.stringMatching(/^seed skills: not synced/),
    ]);
  });

  it("names the skill and version of a single change", () => {
    expect(linesOf({ changes: created("demo") })).toEqual({
      log: ["seed skills: 1 created (demo@1)"],
      warn: [],
    });
  });

  it("lists a group of five", () => {
    const { log } = linesOf({ changes: created("a", "b", "c", "d", "e") });

    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(/^seed skills: 5 created \(/);
    for (const name of ["a", "b", "c", "d", "e"]) {
      expect(log[0]).toContain(`${name}@1`);
    }
  });

  it("gives only the count of a group of six", () => {
    const changes = created("a", "b", "c", "d", "e", "f");

    expect(linesOf({ changes }).log).toEqual(["seed skills: 6 created"]);
  });

  it("counts each step by itself, in one line", () => {
    const changes: SeedSkillChange[] = [
      ...created("a", "b", "c", "d", "e", "f"),
      { name: "x", step: "draft", version: 3 },
      { name: "y", step: "draft", version: 4 },
    ];

    const { log } = linesOf({ changes });

    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(/^seed skills: /);
    expect(log[0]).toContain("6 created");
    expect(log[0]).toMatch(/(^|\D)2 /);
    expect(log[0]).toContain("x@3");
    expect(log[0]).toContain("y@4");
    expect(log[0]).not.toContain("a@1");
  });

  it("warns one line for each problem, without its newlines", () => {
    const { log, warn } = linesOf({
      problems: [
        { name: "broken", at: "description", problem: "Is\nmissing\nhere." },
        { at: "skills/tags.json", problem: "It is not a file." },
      ],
    });

    expect(log).toEqual([]);
    expect(warn).toHaveLength(2);
    for (const line of warn) {
      expect(line).toMatch(/^seed skills: /);
      expect(line).not.toContain("\n");
    }
    expect(warn[0]).toContain("broken");
    expect(warn[0]).toContain("description");
    expect(warn[0]).toContain("Is missing here.");
    expect(warn[1]).toContain("skills/tags.json");
    expect(warn[1]).toContain("It is not a file.");
  });
});
