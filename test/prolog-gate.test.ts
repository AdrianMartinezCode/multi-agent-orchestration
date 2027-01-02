import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { PrologEngine } from "../src/adapters/out/swipl/engine.ts";
import { agentFacts } from "../src/adapters/out/swipl/facts.ts";
import { PrologActionPolicy } from "../src/adapters/out/swipl/prolog-action.policy.ts";
import { PrologReachReader } from "../src/adapters/out/swipl/prolog-reach.reader.ts";
import { PrologRules, readRules } from "../src/adapters/out/swipl/rules.ts";
import type { AgentSpec } from "../src/core/agent/domain/model/agent-spec.ts";
import type { GateInput } from "../src/core/gate/domain/model/gate-input.ts";
import { AGENTS } from "./definitions.ts";
import { GATE_CASES, mem } from "./gate.cases.ts";
import { engine, RULES_DIR } from "./prolog.ts";
import { loadSpecs } from "./support/definitions.ts";

const spec = (
  id: string,
  canMessage: string[],
  over: Partial<AgentSpec> = {},
): AgentSpec => ({
  id,
  name: id,
  route: "provider",
  runner: "native",
  canMessage,
  bash: [],
  web: false,
  systemPrompt: "",
  featureContext: "",
  dir: `agents/${id}`,
  ...over,
});

const RULES_ERROR = { decision: "deny", rule: "rules_error/0" };

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
/** A fresh rules folder: a copy of rules/, or one gate.pl with `text`. */
const rulesFolder = (text?: string): string => {
  const dir = mkdtempSync(join(tmpdir(), "prolog-gate-"));
  dirs.push(dir);
  if (text === undefined) cpSync(RULES_DIR, dir, { recursive: true });
  else writeFileSync(join(dir, "gate.pl"), text);
  return dir;
};

/** Captures stderr; `printed()` gives what was written. */
const stderr = () => {
  const spy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  return { printed: () => spy.mock.calls.map((c) => String(c[0])) };
};
afterEach(() => vi.restoreAllMocks());

/** A gate on its own engine, so its rules do not replace the shared ones. */
const gateOn = async (rulesDir: string, agents: AgentSpec[] = []) => {
  const rules = new PrologRules(await PrologEngine.start(), rulesDir);
  return new PrologActionPolicy({ rules, agents: () => agents });
};

describe("reachable/2", () => {
  engine.consult(readRules(RULES_DIR));
  const reaches = (from: string): unknown =>
    engine.once("findall(T, reachable(F, T), Ts0), sort(Ts0, Ts)", {
      F: from,
    })?.Ts;

  it("follows a chain", () => {
    engine.assertFacts(
      agentFacts([
        spec("planner", ["researcher"]),
        spec("researcher", ["coder"]),
        spec("coder", []),
      ]),
    );
    expect(engine.once("reachable(planner, coder)")).not.toBeNull();
    expect(reaches("planner")).toEqual(["coder", "researcher"]);
  });

  it("fails when there is no path", () => {
    engine.assertFacts(
      agentFacts([spec("planner", ["writer"]), spec("coder", ["planner"])]),
    );
    expect(engine.once("reachable(planner, coder)")).toBeNull();
    expect(reaches("writer")).toEqual([]);
  });

  it("terminates on a cycle", () => {
    engine.assertFacts(
      agentFacts([
        spec("planner", ["writer"]),
        spec("writer", ["coder"]),
        spec("coder", ["planner"]),
      ]),
    );
    expect(reaches("planner")).toEqual(["coder", "planner", "writer"]);
    expect(engine.once("reachable(writer, nobody)")).toBeNull();
  });
});

describe("PrologReachReader.messages", () => {
  it("maps every agent to the others it can reach", () => {
    const reaches = new PrologReachReader({
      rules: new PrologRules(engine, RULES_DIR),
      agents: () => [
        spec("planner", ["writer"]),
        spec("writer", ["planner", "coder"]),
        spec("coder", []),
      ],
    });
    expect(reaches.messages()).toEqual({
      coder: [],
      planner: ["coder", "writer"],
      writer: ["coder", "planner"],
    });
  });
});

describe("PrologReachReader.tasks (ADR 0104)", () => {
  it("follows accepts_tasks_from, and a lead's team route still needs the member to accept", () => {
    const hands = new PrologReachReader({
      rules: new PrologRules(engine, RULES_DIR),
      agents: () => [
        spec("lead", [], { team: "dev", teamRole: "lead" }),
        spec("coder", [], {
          team: "dev",
          teamRole: "member",
          acceptsTasksFrom: ["*"],
        }),
        spec("tester", [], {
          team: "dev",
          teamRole: "member",
          acceptsTasksFrom: ["human"],
        }),
        spec("ops", [], { acceptsTasksFrom: ["lead", "external:*"] }),
      ],
    });
    expect(hands.tasks()).toEqual({
      lead: ["coder", "ops"],
      coder: [],
      tester: ["coder"],
      ops: ["coder"],
    });
  });

  it("applies each agent's own rules: the real roster", async () => {
    const hands = new PrologReachReader({
      rules: new PrologRules(await PrologEngine.start(), RULES_DIR, AGENTS),
      agents: () => loadSpecs(AGENTS),
    }).tasks();
    expect(hands.lead).toEqual([
      "architect",
      "builder",
      "debugger",
      "planner",
      "researcher",
      "reviewer",
      "scout",
      "ux-evaluator",
      "verifier",
    ]);
    expect(hands["ml-planner"]).toEqual([
      "data-curator",
      "data-generator",
      "ml-engineer",
      "model-evaluator",
      "researcher",
      "reviewer",
    ]);
    expect(hands["ui-lead"]).toEqual([
      "builder",
      "ui-designer",
      "ux-evaluator",
    ]);
    expect(hands.ops).toEqual(["builder", "debugger", "lead"]);
    expect(hands.architect).toEqual(["researcher", "scout"]);
    expect(hands.builder).toEqual([]);
  });
});

describe("PrologActionPolicy", () => {
  it("asserts every agent from agents(), not only the actor", async () => {
    const gate = await gateOn(
      rulesFolder(
        ":- dynamic can_message/2.\n" +
          "action_term(L, T) :- T =.. L.\n" +
          "decide(A, send(To), allow, 'peer/0') :- can_message(To, A), !.\n" +
          "decide(_, _, deny, 'default_deny/0').\n",
      ),
      [spec("writer", ["planner"])],
    );
    await expect(
      gate.decide({
        agent: "planner",
        action: { kind: "send_message", to: "writer", body: "x" },
      }),
    ).resolves.toEqual({ decision: "allow", rule: "peer/0" });
  });

  it("a broken rules file gives rules_error/0 for every input, printed once", async () => {
    const err = stderr();
    const gate = await gateOn(rulesFolder("decide(_, _, allow, x) :- .\n"));
    for (const { input } of GATE_CASES) {
      await expect(gate.decide(input)).resolves.toEqual(RULES_ERROR);
    }
    expect(err.printed()).toHaveLength(1);
    expect(err.printed()[0]).toMatch(/rules_error.*Syntax/s);
  });

  it("a missing rules folder gives rules_error/0", async () => {
    stderr();
    const gate = await gateOn(join(rulesFolder(), "nope"));
    await expect(
      gate.decide(GATE_CASES[0]?.input as GateInput),
    ).resolves.toEqual(RULES_ERROR);
  });

  it("a decide query that fails or throws gives rules_error/0", async () => {
    stderr();
    const gate = await gateOn(
      rulesFolder(
        "action_term(L, T) :- T =.. L.\n" +
          "decide(human, _, allow, 'human_any/0') :- !.\n" +
          "decide(boom, _, _, _) :- throw(boom).\n",
      ),
    );
    const remember = mem({
      kind: "remember",
      note: "x",
      scope: "role",
      topic: "t",
    });
    await expect(
      gate.decide({ agent: "human", action: remember }),
    ).resolves.toEqual({
      decision: "allow",
      rule: "human_any/0",
    });
    for (const agent of ["writer", "boom"]) {
      await expect(gate.decide({ agent, action: remember })).resolves.toEqual(
        RULES_ERROR,
      );
    }
  });
});

describe("reload", () => {
  it("applies a changed limit in rules/core/limits.pl on the next turn", async () => {
    const dir = rulesFolder();
    const turn = (turns: number): GateInput => ({
      agent: "planner",
      action: { kind: "turn" },
      spec: spec("planner", []),
      thread: { id: "t1", hops: 0, turns },
    });
    const gate = await gateOn(dir);
    await expect(gate.decide(turn(5))).resolves.toEqual({
      decision: "allow",
      rule: "turn_limit/1",
    });
    writeFileSync(
      join(dir, "core", "limits.pl"),
      "max_hops(10).\nmax_thread_turns(5).\n",
    );
    await expect(gate.decide(turn(5))).resolves.toEqual({
      decision: "deny",
      rule: "turn_limit/1",
    });
  });

  it("a missing limit fails closed", async () => {
    const dir = rulesFolder();
    rmSync(join(dir, "core", "limits.pl"));
    stderr();
    const gate = await gateOn(dir);
    await expect(
      gate.decide({
        agent: "planner",
        action: { kind: "turn" },
        spec: spec("planner", []),
        thread: { id: "t1", hops: 0, turns: 0 },
      }),
    ).resolves.toEqual(RULES_ERROR);
  });

  const researcher = spec("researcher", [], { web: true });
  const webSearch: GateInput = {
    agent: "researcher",
    action: { kind: "tool", tool: "WebSearch", input: { query: "x" } },
    spec: researcher,
  };

  it("applies an edit, a broken file and a fix on the next decision", async () => {
    const dir = rulesFolder();
    const file = join(dir, "features", "tools.pl");
    const original = readFileSync(file, "utf8");
    const gate = await gateOn(dir, [researcher]);
    await expect(gate.decide(webSearch)).resolves.toEqual({
      decision: "allow",
      rule: "web_allowed/1",
    });

    // Remove the web_allowed/1 clause: WebSearch falls to the default deny.
    const withoutWeb = original.replace(
      /^feature_rule\(tools, Agent, tool\(Name, _\), D, 'web_allowed\/1'\)[\s\S]*?\.\n/m,
      "",
    );
    expect(withoutWeb).not.toBe(original);
    writeFileSync(file, withoutWeb);
    await expect(gate.decide(webSearch)).resolves.toEqual({
      decision: "deny",
      rule: "default_deny/0",
    });

    const err = stderr();
    writeFileSync(file, `${original}\nbroken( :- .\n`);
    await expect(gate.decide(webSearch)).resolves.toEqual(RULES_ERROR);
    await expect(gate.decide(webSearch)).resolves.toEqual(RULES_ERROR);
    expect(err.printed()).toHaveLength(1);

    writeFileSync(file, original);
    await expect(gate.decide(webSearch)).resolves.toEqual({
      decision: "allow",
      rule: "web_allowed/1",
    });
  });
});
