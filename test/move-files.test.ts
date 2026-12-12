// scripts/move-files.ts on a throwaway git repo: moves, importers, a moving
// file's own imports, re-exports, dynamic imports, path strings, refusals.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { moveFiles, parsePairs } from "../scripts/move-files.ts";

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

/** A git repo holding `files`, all added to the index. */
function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "move-files-"));
  roots.push(root);
  execFileSync("git", ["init", "-q"], { cwd: root });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  execFileSync("git", ["add", "."], { cwd: root });
  return root;
}
const read = (root: string, path: string) =>
  readFileSync(join(root, path), "utf8");

describe("moveFiles", () => {
  it("rewrites the importers of a moved file", () => {
    const root = fixture({
      "src/b.ts": "export const b = 1;\n",
      "src/a.ts": 'import { b } from "./b.ts";\nexport const a = b;\n',
      "src/deep/c.ts": 'import type { b } from "../b.ts";\n',
      "test/a.test.ts": 'import { b } from "../src/b.ts";\n',
      "web/src/w.ts": 'export type { b } from "../../src/b.ts";\n',
      "src/other.ts": 'import { x } from "./a.ts";\nimport "node:fs";\n',
    });
    moveFiles(root, [["src/b.ts", "src/lib/b.ts"]]);
    expect(existsSync(join(root, "src/b.ts"))).toBe(false);
    expect(read(root, "src/lib/b.ts")).toBe("export const b = 1;\n");
    expect(read(root, "src/a.ts")).toContain('from "./lib/b.ts"');
    expect(read(root, "src/deep/c.ts")).toContain('from "../lib/b.ts"');
    expect(read(root, "test/a.test.ts")).toContain('from "../src/lib/b.ts"');
    expect(read(root, "web/src/w.ts")).toContain('from "../../src/lib/b.ts"');
    expect(read(root, "src/other.ts")).toBe(
      'import { x } from "./a.ts";\nimport "node:fs";\n',
    );
  });

  it("rewrites the outgoing imports of a file that moves", () => {
    const root = fixture({
      "src/b.ts": [
        'import { c } from "./c.ts";',
        'import { d } from "./d.ts";',
        'import { e } from "../scripts/e.ts";',
        'import { yaml } from "yaml";',
        'import type { T } from "./data.json";',
        "",
      ].join("\n"),
      "src/c.ts": "export const c = 1;\n",
      "src/d.ts": "export const d = 1;\n",
      "scripts/e.ts": "export const e = 1;\n",
      "src/data.json": "{}\n",
    });
    // b moves; d moves with it; c stays.
    moveFiles(root, [
      ["src/b.ts", "src/lib/b.ts"],
      ["src/d.ts", "src/lib/d.ts"],
    ]);
    expect(read(root, "src/lib/b.ts")).toBe(
      [
        'import { c } from "../c.ts";',
        'import { d } from "./d.ts";',
        'import { e } from "../../scripts/e.ts";',
        'import { yaml } from "yaml";',
        'import type { T } from "../data.json";',
        "",
      ].join("\n"),
    );
  });

  it("rewrites re-exports, mocks and URL paths, and leaves comments alone", () => {
    const root = fixture({
      "src/b.ts": "export const b = 1;\n",
      "src/index.ts": [
        'export * from "./b.ts";',
        'export { b as bb } from "./b.ts";',
        'export type { b as bt } from "./b.ts";',
        '// import { b } from "./b.ts";',
        '/* import { b } from "./b.ts"; */',
        "",
      ].join("\n"),
      "test/m.test.ts": [
        'vi.mock("../src/b.ts", () => ({}));',
        'const m = await vi.importActual<typeof B>("../src/b.ts");',
        'const u = new URL("../src/b.ts", import.meta.url);',
        "",
      ].join("\n"),
    });
    moveFiles(root, [["src/b.ts", "src/lib/b.ts"]]);
    expect(read(root, "src/index.ts")).toBe(
      [
        'export * from "./lib/b.ts";',
        'export { b as bb } from "./lib/b.ts";',
        'export type { b as bt } from "./lib/b.ts";',
        '// import { b } from "./b.ts";',
        '/* import { b } from "./b.ts"; */',
        "",
      ].join("\n"),
    );
    expect(read(root, "test/m.test.ts")).toBe(
      [
        'vi.mock("../src/lib/b.ts", () => ({}));',
        'const m = await vi.importActual<typeof B>("../src/lib/b.ts");',
        'const u = new URL("../src/lib/b.ts", import.meta.url);',
        "",
      ].join("\n"),
    );
  });

  it("rewrites a dynamic import", () => {
    const root = fixture({
      "src/b.ts": "export const b = 1;\n",
      "src/a.ts": 'export const load = () => import("./b.ts");\n',
      "src/lazy/z.ts": 'const m = await import("../b.ts");\n',
    });
    moveFiles(root, [["src/b.ts", "src/lib/b.ts"]]);
    expect(read(root, "src/a.ts")).toContain('import("./lib/b.ts")');
    expect(read(root, "src/lazy/z.ts")).toContain('import("../lib/b.ts")');
  });

  it("rewrites repo-relative path strings in test/ and package.json", () => {
    const root = fixture({
      "src/b.ts": "export const b = 1;\n",
      "src/b-other.ts": "export const o = 1;\n",
      "test/guard.test.ts": [
        'const ALLOWED = { "src/b.ts": "why", "src/b-other.ts": "kept" };',
        'const p = join(root, "src/b.ts");',
        'const q = "../../src/b.ts";',
        "",
      ].join("\n"),
      "package.json": '{ "scripts": { "go": "tsx src/b.ts --x" } }\n',
      "docs/note.md": "see src/b.ts\n",
    });
    moveFiles(root, [["src/b.ts", "src/lib/b.ts"]]);
    expect(read(root, "test/guard.test.ts")).toBe(
      [
        'const ALLOWED = { "src/lib/b.ts": "why", "src/b-other.ts": "kept" };',
        'const p = join(root, "src/lib/b.ts");',
        'const q = "../../src/b.ts";',
        "",
      ].join("\n"),
    );
    expect(read(root, "package.json")).toContain("tsx src/lib/b.ts --x");
    expect(read(root, "docs/note.md")).toBe("see src/b.ts\n");
  });

  it("refuses an existing target or a missing source and changes nothing", () => {
    const root = fixture({
      "src/b.ts": "export const b = 1;\n",
      "src/c.ts": "export const c = 1;\n",
      "src/a.ts": 'import { b } from "./b.ts";\n',
    });
    expect(() => moveFiles(root, [["src/b.ts", "src/c.ts"]])).toThrow(
      /target exists: src\/c\.ts/,
    );
    expect(() => moveFiles(root, [["src/nope.ts", "src/n.ts"]])).toThrow(
      /source missing: src\/nope\.ts/,
    );
    // the second pair is bad: the first must not have run
    expect(() =>
      moveFiles(root, [
        ["src/b.ts", "src/lib/b.ts"],
        ["src/c.ts", "src/lib/b.ts"],
      ]),
    ).toThrow(/two files to src\/lib\/b\.ts/);
    expect(existsSync(join(root, "src/b.ts"))).toBe(true);
    expect(read(root, "src/a.ts")).toBe('import { b } from "./b.ts";\n');
  });

  it("refuses a repeated, untracked or folder source before any move", () => {
    const root = fixture({
      "src/b.ts": "export const b = 1;\n",
      "src/c.ts": "export const c = 1;\n",
      "src/dir/d.ts": "export const d = 1;\n",
      "src/a.ts": 'import { b } from "./b.ts";\n',
    });
    writeFileSync(join(root, "src/loose.ts"), "export const l = 1;\n");
    const status = () =>
      execFileSync("git", ["status", "--porcelain"], {
        cwd: root,
        encoding: "utf8",
      });
    const before = status();
    // the bad pair comes second: the first must not have run
    expect(() =>
      moveFiles(root, [
        ["src/c.ts", "src/lib/c.ts"],
        ["src/c.ts", "src/lib/c2.ts"],
      ]),
    ).toThrow(/source listed twice: src\/c\.ts/);
    expect(() =>
      moveFiles(root, [
        ["src/c.ts", "src/lib/c.ts"],
        ["src/loose.ts", "src/lib/loose.ts"],
      ]),
    ).toThrow(/source not tracked by git: src\/loose\.ts/);
    expect(() =>
      moveFiles(root, [
        ["src/c.ts", "src/lib/c.ts"],
        ["src/dir", "src/lib/dir"],
      ]),
    ).toThrow(/source is a folder: src\/dir/);
    expect(status()).toBe(before);
    expect(existsSync(join(root, "src/c.ts"))).toBe(true);
    expect(existsSync(join(root, "src/lib"))).toBe(false);
    expect(read(root, "src/a.ts")).toBe('import { b } from "./b.ts";\n');
  });

  it("--dry-run reports the work and changes nothing", () => {
    const root = fixture({
      "src/b.ts": "export const b = 1;\n",
      "src/a.ts": 'import { b } from "./b.ts";\n',
    });
    const report = moveFiles(root, [["src/b.ts", "src/lib/b.ts"]], {
      dryRun: true,
    });
    expect(report.moved).toEqual([["src/b.ts", "src/lib/b.ts"]]);
    expect(report.rewritten).toEqual(["src/a.ts"]);
    expect(existsSync(join(root, "src/b.ts"))).toBe(true);
    expect(read(root, "src/a.ts")).toBe('import { b } from "./b.ts";\n');
  });
});

describe("parsePairs", () => {
  const files: Record<string, string> = {
    "m.json": '{ "src/a.ts": "src/x/a.ts" }',
    "n.json": '[["src/b.ts", "src/x/b.ts"]]',
  };
  const readJson = (p: string) => files[p] ?? "";

  it("reads old=new arguments and JSON files of pairs", () => {
    expect(
      parsePairs(["src/c.ts=src/x/c.ts", "m.json", "n.json"], readJson),
    ).toEqual([
      ["src/c.ts", "src/x/c.ts"],
      ["src/a.ts", "src/x/a.ts"],
      ["src/b.ts", "src/x/b.ts"],
    ]);
  });

  it("rejects an argument that is neither", () => {
    expect(() => parsePairs(["src/c.ts"], readJson)).toThrow(/old=new/);
  });
});
