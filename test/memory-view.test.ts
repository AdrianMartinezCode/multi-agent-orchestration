import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeTopic } from "../src/features/memory/app/files.ts";
import { memoryDir, projectKey } from "../src/features/memory/app/names.ts";
import { memoryView } from "../src/features/memory/app/view.ts";

let root: string;
let agentDir: string;
let mem: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "memory-view-"));
  agentDir = join(root, "agents", "coder");
  mkdirSync(agentDir, { recursive: true });
  mem = memoryDir(join(root, "data", "memory"), "coder");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const topic = (dir: string, name: string, notes: string[]) =>
  writeTopic(dir, {
    name,
    description: `about ${name}`,
    always: false,
    modified: null,
    notes,
  });

describe("memoryView", () => {
  it("lists legacy first, then role topics and projects by name, without msg tags", () => {
    topic(join(mem, "role"), "zeta", ["z <!-- msg:m1 -->"]);
    topic(join(mem, "role"), "alpha", ["a"]);
    mkdirSync(join(agentDir, "memory"));
    writeFileSync(join(agentDir, "memory", "MEMORY.md"), "- old note\n");
    for (const repo of ["/r/b-app", "/r/a-app"]) {
      const key = projectKey(mem, repo, { create: true });
      topic(join(mem, "projects", key), "pipeline", [`p ${key}`]);
    }

    const view = memoryView(mem, agentDir);
    expect(view.dir).toBe(mem);
    expect(view.role.map((t) => t.name)).toEqual(["legacy", "alpha", "zeta"]);
    expect(view.role.map((t) => t.readOnly)).toEqual([true, false, false]);
    expect(view.role[0]?.notes).toEqual(["old note"]);
    expect(view.role[2]).toMatchObject({
      description: "about zeta",
      always: false,
      notes: ["z"],
      modified: expect.any(String),
    });
    expect(view.projects.map((p) => [p.key, p.path])).toEqual([
      ["a-app", "/r/a-app"],
      ["b-app", "/r/b-app"],
    ]);
    expect(view.projects[0]?.topics[0]).toMatchObject({
      name: "pipeline",
      readOnly: false,
      notes: ["p a-app"],
    });
  });

  it("is empty when nothing is on disk", () => {
    expect(memoryView(mem, agentDir)).toEqual({
      dir: mem,
      role: [],
      projects: [],
    });
  });
});
