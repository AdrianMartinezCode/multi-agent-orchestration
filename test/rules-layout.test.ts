// How the rules folder is loaded: subfolders, files that go away, and the
// per-file clauses of a multifile predicate (ADR 0034, 0147).
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { PrologEngine } from "../src/adapters/swipl/engine.ts";
import { PrologRules, readRules } from "../src/adapters/swipl/rules.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** A rules folder with `files` (path below it → text). */
function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "rules-layout-"));
  dirs.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

const clauses = (engine: PrologEngine): unknown =>
  engine.once("findall(X, m(X), Xs0), msort(Xs0, Xs)")?.Xs;

describe("readRules", () => {
  it("reads subfolders, in load order: top, lib, core, features", () => {
    const dir = folder({
      "z.pl": "",
      "features/a.pl": "",
      "core/b.pl": "",
      "lib/c.pl": "",
      "core/a.pl": "",
      "notes.txt": "",
    });
    expect(readRules(dir).map((f) => f.name)).toEqual([
      "z.pl",
      "lib/c.pl",
      "core/a.pl",
      "core/b.pl",
      "features/a.pl",
    ]);
  });

  it("reads only the top level when asked", () => {
    const dir = folder({ "a.pl": "", "core/b.pl": "" });
    expect(readRules(dir, false).map((f) => f.name)).toEqual(["a.pl"]);
  });
});

describe("loading a rules folder with subfolders", () => {
  const base = ":- dynamic m/1.\n:- multifile m/1.\n";

  it("keeps each file's clauses of a multifile predicate apart on reload", async () => {
    const dir = folder({
      "core/base.pl": base,
      "features/x.pl": "m(x).\n",
      "features/y.pl": "m(y).\n",
    });
    const engine = await PrologEngine.start();
    const rules = new PrologRules(engine, dir);
    rules.load();
    expect(clauses(engine)).toEqual(["x", "y"]);

    writeFileSync(join(dir, "features/x.pl"), "m(changed).\n");
    rules.load();
    expect(clauses(engine)).toEqual(["changed", "y"]);
  });

  it("consults a file that went away empty, so its clauses are gone", async () => {
    const dir = folder({
      "core/base.pl": base,
      "features/x.pl": "m(x).\n",
      "features/y.pl": "m(y).\n",
    });
    const engine = await PrologEngine.start();
    const rules = new PrologRules(engine, dir);
    rules.load();
    unlinkSync(join(dir, "features/y.pl"));
    rules.load();
    expect(clauses(engine)).toEqual(["x"]);
  });

  it("rejects a file outside the known folders", async () => {
    const engine = await PrologEngine.start();
    expect(() =>
      engine.consult([{ name: "other/x.pl", text: "m(x).\n" }]),
    ).toThrow("bad rules file name");
    expect(() =>
      engine.consult([{ name: "../x.pl", text: "m(x).\n" }]),
    ).toThrow("bad rules file name");
  });
});
