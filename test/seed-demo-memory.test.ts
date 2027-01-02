import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AGENTS } from "./definitions.ts";

const repo = resolve(import.meta.dirname, "..");

/** Agents in the repo with a legacy MEMORY.md. */
const legacyMemories = () =>
  readdirSync(AGENTS)
    .filter((id) => existsSync(join(AGENTS, id, "memory", "MEMORY.md")))
    .sort();

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "seed-demo-memory-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("seed-demo memory", () => {
  it("writes agent memory only next to the database", () => {
    const before = legacyMemories();
    const repoMemory = existsSync(join(repo, "data", "memory"));
    mkdirSync(join(root, "sandbox"));
    execFileSync(
      join(repo, "node_modules", ".bin", "tsx"),
      [
        join(repo, "scripts", "seed-demo.ts"),
        join(root, "sandbox", "agents.db"),
      ],
      { cwd: root, stdio: "pipe", timeout: 60_000 },
    );

    expect(existsSync(join(root, "data", "memory"))).toBe(false);
    const mem = join(root, "sandbox", "memory");
    const role = join(mem, "builder", "role");
    expect(existsSync(role)).toBe(true);
    expect(readdirSync(role).some((f) => f.endsWith(".md"))).toBe(true);
    const projects = join(mem, "builder", "projects");
    const keys = existsSync(projects) ? readdirSync(projects).sort() : [];
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe("my-app");
    expect(keys[1]).toMatch(/^my-app-/);
    for (const key of keys) {
      expect(existsSync(join(projects, key, ".path"))).toBe(true);
    }
    expect(existsSync(join(mem, "lead"))).toBe(false);

    expect(legacyMemories()).toEqual(before);
    expect(existsSync(join(repo, "data", "memory"))).toBe(repoMemory);
  }, 90_000);
});
