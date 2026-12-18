// Library rules: an agent declares uses(Rule) and rules/lib answers it with
// lib_restrict/5, like a restrict/3 clause of its own (ADR 0147).
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import type { Action } from "../src/core/domain/types.ts";
import type { GateInput } from "../src/ports/gate.ts";
import { engine, prolog, RULES_DIR } from "./prolog.ts";

let root: string;
let agentsDir: string;
let rulesDir: string;
/** The agent under test and one that declares nothing. A new pair per test: the engine is shared. */
let me: string;
let other: string;
let count = 0;

/** A library rule for the tests: no `Bash` call may name `secret`. */
const FIXTURE_RULE =
  "lib_restrict(no_secret(Name), _, tool(_, bash(_, Cmd)), deny, Name) :-\n" +
  "    sub_atom(Cmd, _, _, _, secret).\n";

function write(base: string, file: string, text: string) {
  const path = join(base, file);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

beforeEach(() => {
  count += 1;
  me = `builder${count}`;
  other = `scout${count}`;
  root = mkdtempSync(join(tmpdir(), "lib-rules-"));
  agentsDir = join(root, "agents");
  rulesDir = join(root, "rules");
  cpSync(RULES_DIR, rulesDir, { recursive: true });
  write(rulesDir, "lib/fixture.pl", FIXTURE_RULE);
  for (const id of [me, other]) {
    write(
      agentsDir,
      `${id}/agent.md`,
      '---\nrunner: claude-cli\nworkspace: repo\nbash: [git]\naccepts_tasks_from: ["*"]\n---\nWork.\n',
    );
  }
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

const uses = (text: string, file = "own.pl") =>
  write(agentsDir, `${me}/rules/${file}`, text);

const bash = (command: string): Action => ({
  kind: "tool",
  tool: "Bash",
  input: { command },
});

const run = (agent: string, command: string) => {
  const { gate } = prolog(agentsDir, { rulesDir });
  const spec = new Agent({ dir: join(agentsDir, agent) }).load();
  const input: GateInput = {
    agent,
    action: bash(command),
    spec,
    workdir: join(root, "work"),
  };
  return gate(input);
};

const ALLOWED = { decision: "allow", rule: "bash_allowed/2" };

describe("uses/1 (ADR 0147)", () => {
  it("applies a library rule under the name the declaration gives, to that agent only", async () => {
    uses("uses(no_secret(keep_secret)).\n");
    await expect(run(me, "git secret")).resolves.toEqual({
      decision: "deny",
      rule: `${me}:keep_secret`,
    });
    await expect(run(me, "git status")).resolves.toEqual(ALLOWED);
    await expect(run(other, "git secret")).resolves.toEqual(ALLOWED);
  });

  it("answers after the agent's own restrict/3 clauses, and a tie goes to the first", async () => {
    uses(
      "uses(no_secret(from_library)).\n" +
        "restrict(tool(_, bash(_, _)), deny, from_restrict).\n",
    );
    await expect(run(me, "git secret")).resolves.toEqual({
      decision: "deny",
      rule: `${me}:from_restrict`,
    });
  });

  it("adds up across files, in file order", async () => {
    uses("uses(no_secret(first)).\n");
    uses("uses(no_secret(second)).\n", "zz.pl");
    await expect(run(me, "git secret")).resolves.toEqual({
      decision: "deny",
      rule: `${me}:first`,
    });
  });

  it("fails closed on a rule the library does not have", async () => {
    uses("uses(no_such_rule).\n");
    await expect(run(me, "git status")).resolves.toEqual({
      decision: "deny",
      rule: `${me}:rules_error`,
    });
    await expect(run(other, "git status")).resolves.toEqual(ALLOWED);
  });

  it("never loosens what the gate denied", async () => {
    uses("uses(no_secret(keep_secret)).\n");
    await expect(run(me, "rm secret")).resolves.toEqual({
      decision: "deny",
      rule: "bash_allowed/2",
    });
  });
});

describe("delegate_only_or_ask (ADR 0160)", () => {
  // The library's answer for one task, read straight from lib_restrict/5.
  const answer = (to: string) => {
    prolog(agentsDir, { rulesDir });
    const found = engine.once(
      "lib_restrict(delegate_only_or_ask(x, [scout, researcher]), A, create_task(To, _), D, N)",
      { A: me, To: to },
    );
    return found === null ? null : { decision: found.D, name: found.N };
  };

  it("lets a listed agent through without a word", () => {
    expect(answer("scout")).toBeNull();
    expect(answer("researcher")).toBeNull();
  });

  it("asks for a plugin agent, which has a dot in its id", () => {
    expect(answer("demo.dev")).toEqual({ decision: "ask", name: "x" });
  });

  it("denies a core agent that is not listed", () => {
    expect(answer("builder")).toEqual({ decision: "deny", name: "x" });
  });

  // The same three, as `create_task` through the whole gate: the agent declares
  // the rule, the receivers exist and accept tasks from anyone.
  describe("through the whole gate", () => {
    const task = (to: string) => {
      const { gate } = prolog(agentsDir, { rulesDir });
      const spec = new Agent({ dir: join(agentsDir, me) }).load();
      const action: Action = { kind: "create_task", agent: to, input: "go" };
      return gate({ agent: me, action, spec, workdir: join(root, "work") });
    };
    const receiver = (id: string) =>
      write(
        agentsDir,
        `${id}/agent.md`,
        '---\nrunner: claude-cli\nworkspace: repo\nbash: [git]\naccepts_tasks_from: ["*"]\n---\nWork.\n',
      );

    it("allows a task for a listed agent, asks for a plugin agent and denies another core agent", async () => {
      const listed = `scout${count}x`;
      const core = `builder${count}x`;
      const plugin = `demo${count}.dev`;
      for (const id of [listed, core, plugin]) receiver(id);
      uses(`uses(delegate_only_or_ask(x, [${listed}])).\n`);
      await expect(task(listed)).resolves.toMatchObject({ decision: "allow" });
      await expect(task(plugin)).resolves.toEqual({
        decision: "ask",
        rule: `${me}:x`,
      });
      await expect(task(core)).resolves.toEqual({
        decision: "deny",
        rule: `${me}:x`,
      });
    });
  });
});

describe("git commit flag helpers (no_verify_skip)", () => {
  // Loads rules/ into the shared engine, so the helpers can be asked directly.
  beforeEach(() => {
    prolog(agentsDir, { rulesDir });
  });

  const takesValue = (word: string) =>
    engine.once("takes_value(W)", { W: word }) !== null;
  const beforeValue = (letters: string) =>
    engine.once("before_value(Flags, Before)", {
      Flags: [...letters],
    })?.Before;

  it("takes_value: -m, -F, -C, -c and -t take the next word when last in a cluster", () => {
    for (const w of ["-m", "-F", "-C", "-c", "-t", "-am", "-nC", "-ac", "-nt"])
      expect(takesValue(w), w).toBe(true);
  });

  it("takes_value: a value flag that is not last keeps the rest of the word as its value", () => {
    for (const w of ["-C:/m", "-Cm", "-tm", "-cm", "-mC", "-Fm", "-Ct"])
      expect(takesValue(w), w).toBe(false);
  });

  it("before_value stops at the first of m, F, C, c, t", () => {
    expect(beforeValue("C:/m")).toEqual([]);
    expect(beforeValue("nCm")).toEqual(["n"]);
    expect(beforeValue("antm")).toEqual(["a", "n"]);
    expect(beforeValue("acn")).toEqual(["a"]);
    expect(beforeValue("tn")).toEqual([]);
    expect(beforeValue("an")).toEqual(["a", "n"]);
  });
});
