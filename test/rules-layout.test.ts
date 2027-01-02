// How the rules folder is loaded: subfolders, files that go away, and the
// per-file clauses of a multifile predicate (ADR 0034, 0147).
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { PrologEngine } from "../src/adapters/out/swipl/engine.ts";
import { PrologActionPolicy } from "../src/adapters/out/swipl/prolog-action.policy.ts";
import { PrologRules, readRules } from "../src/adapters/out/swipl/rules.ts";
import type { AgentSpec } from "../src/core/agent/domain/model/agent-spec.ts";
import type { GateInput } from "../src/core/gate/domain/model/gate-input.ts";
import { RULES } from "./definitions.ts";

const RULES_DIR = RULES;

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

describe("the project's rules", () => {
  const spec: AgentSpec = {
    id: "planner",
    name: "planner",
    route: "provider",
    runner: "native",
    canMessage: [],
    bash: [],
    web: false,
    systemPrompt: "",
    featureContext: "",
    dir: "agents/planner",
  };
  const turn: GateInput = {
    agent: "planner",
    action: { kind: "turn" },
    spec,
    thread: { id: "t1", hops: 0, turns: 0 },
  };

  /** A copy of rules/ and a gate over it, on its own engine. */
  async function copy() {
    const dir = mkdtempSync(join(tmpdir(), "rules-layout-"));
    dirs.push(dir);
    cpSync(RULES_DIR, dir, { recursive: true });
    const engine = await PrologEngine.start();
    const rules = new PrologRules(engine, dir);
    return {
      dir,
      engine,
      gate: new PrologActionPolicy({ rules, agents: () => [spec] }),
    };
  }

  it("has clauses for every feature in feature_order, and only for those", async () => {
    const { engine, gate } = await copy();
    await gate.decide(turn);
    const answer = engine.once(
      "findall(F, clause(feature_rule(F, _, _, _, _), _), Fs0), sort(Fs0, Fs), " +
        "feature_order(Order), subtract(Fs, Order, Extra), subtract(Order, Fs, Empty)",
    );
    expect(answer?.Extra).toEqual([]);
    expect(answer?.Empty).toEqual([]);
  });

  it("drops a feature's clauses when its file is deleted", async () => {
    const { dir, gate } = await copy();
    await expect(gate.decide(turn)).resolves.toEqual({
      decision: "allow",
      rule: "turn_limit/1",
    });
    unlinkSync(join(dir, "features", "turns.pl"));
    await expect(gate.decide(turn)).resolves.toEqual({
      decision: "deny",
      rule: "default_deny/0",
    });
  });

  it("fails closed on a syntax error in a feature file", async () => {
    const { dir, gate } = await copy();
    await gate.decide(turn);
    const err = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    writeFileSync(join(dir, "features", "memory.pl"), "broken( :- .\n");
    await expect(gate.decide(turn)).resolves.toEqual({
      decision: "deny",
      rule: "rules_error/0",
    });
    err.mockRestore();
  });
});
