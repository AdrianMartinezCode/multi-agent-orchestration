import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Counts real YAML parses: the page's routes and the dispatcher's poll load
// every agent again and again, and each load reads its team and all workflows.
const parsed = vi.hoisted(() => ({ texts: [] as string[] }));
vi.mock("yaml", async (original) => {
  const real = await original<typeof import("yaml")>();
  return {
    ...real,
    parse: (text: string) => {
      parsed.texts.push(text);
      return real.parse(text);
    },
  };
});

// The setup file has loaded these modules already, with the real `yaml`.
vi.resetModules();
(await import("../src/main/features.ts")).wireFeatures();
const { loadSpecs } = await import("../src/adapters/definitions/agents.ts");
const { splitFrontmatter } = await import(
  "../src/adapters/definitions/frontmatter.ts"
);

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "frontmatter-cache-"));
  parsed.texts = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function agent(id: string, name: string) {
  mkdirSync(join(root, "agents", id), { recursive: true });
  writeFileSync(
    join(root, "agents", id, "agent.md"),
    `---\nname: ${name}\nrunner: native\nmodel: m\n---\nHi.\n`,
  );
}

it("parses each file's frontmatter once however often the agents load", () => {
  agent("a", "Cache A");
  agent("b", "Cache B");
  mkdirSync(join(root, "teams", "t"), { recursive: true });
  writeFileSync(
    join(root, "teams", "t", "team.md"),
    "---\nname: Cache T\ndescription: Two agents\nlead: a\nmembers: [b]\n---\nWork.\n",
  );
  const load = () => loadSpecs(join(root, "agents"), join(root, "memory"));
  expect(load().map((s) => s.team)).toEqual(["t", "t"]);
  load();
  expect(new Set(parsed.texts).size).toBe(3);
  expect(parsed.texts.length).toBe(3);
});

it("sees an edit on the next load, also one of the same size", () => {
  agent("a", "Edit 1");
  const names = () =>
    loadSpecs(join(root, "agents"), join(root, "memory")).map((s) => s.name);
  expect(names()).toEqual(["Edit 1"]);
  agent("a", "Edit 2");
  expect(names()).toEqual(["Edit 2"]);
});

it("gives each caller its own data", () => {
  const text = "---\ntags: [own]\n---\n";
  const first = splitFrontmatter(text, "x.md").data as { tags: string[] };
  first.tags.push("changed");
  expect(splitFrontmatter(text, "x.md").data).toEqual({ tags: ["own"] });
});

it("names the asking file each time a broken text is read", () => {
  const text = "---\nname: [broken\n---\n";
  expect(() => splitFrontmatter(text, "one.md")).toThrow(/one\.md/);
  expect(() => splitFrontmatter(text, "two.md")).toThrow(/two\.md/);
});
