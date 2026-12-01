import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrologEngine } from "../src/prolog/engine.ts";
import { agentFacts } from "../src/prolog/facts.ts";
import { createPrologGate, readRules } from "../src/prolog/gate.ts";
import type { AgentSpec } from "../src/types.ts";
import { GATE_CASES } from "./gate.cases.ts";

const spec = (id: string, canMessage: string[]): AgentSpec => ({
  id,
  name: id,
  route: "provider",
  canMessage,
  bash: [],
  web: false,
  systemPrompt: "",
  memory: "",
  dir: `agents/${id}`,
});

let engine: PrologEngine;
beforeAll(async () => {
  engine = await PrologEngine.start();
  engine.consult(readRules("rules"));
});

describe("reachable/2", () => {
  const reaches = (from: string): unknown =>
    engine.once("findall(T, reachable(F, T), Ts0), sort(Ts0, Ts)", { F: from })
      ?.Ts;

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

describe("createPrologGate", () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });
  /** A fresh rules folder holding one gate.pl. */
  const rulesWith = (text: string): string => {
    const dir = mkdtempSync(join(tmpdir(), "prolog-gate-"));
    dirs.push(dir);
    writeFileSync(join(dir, "gate.pl"), text);
    return dir;
  };

  const quiet = () =>
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

  it("asserts every agent from agents(), not only the actor", async () => {
    // A rule that reads another agent's facts, in its own engine.
    const own = await PrologEngine.start();
    const rulesDir = rulesWith(
      ":- dynamic can_message/2.\n" +
        "action_term(L, T) :- T =.. L.\n" +
        "decide(A, send(To), allow, 'peer/0') :- can_message(To, A), !.\n" +
        "decide(_, _, deny, 'default_deny/0').\n",
    );
    const gate = createPrologGate({
      engine: own,
      rulesDir,
      agents: () => [spec("writer", ["planner"])],
    });
    await expect(
      gate({
        agent: "planner",
        action: { kind: "send_message", to: "writer", body: "x" },
      }),
    ).resolves.toEqual({ decision: "allow", rule: "peer/0" });
  });

  it("a broken rules file gives rules_error/0 for every input", async () => {
    const rulesDir = rulesWith("decide(_, _, allow, x) :- .\n");
    const err = quiet();
    const gate = createPrologGate({
      engine: await PrologEngine.start(),
      rulesDir,
      agents: () => [],
    });
    for (const { input } of GATE_CASES) {
      await expect(gate(input)).resolves.toEqual({
        decision: "deny",
        rule: "rules_error/0",
      });
    }
    expect(String(err.mock.calls[0]?.[0])).toMatch(/rules_error.*Syntax/s);
    err.mockRestore();
  });

  it("a decide query that fails or throws gives rules_error/0", async () => {
    const rulesDir = rulesWith(
      "action_term(L, T) :- T =.. L.\n" +
        "decide(human, _, allow, 'human_any/0') :- !.\n" +
        "decide(boom, _, _, _) :- throw(boom).\n",
    );
    const err = quiet();
    const gate = createPrologGate({
      engine: await PrologEngine.start(),
      rulesDir,
      agents: () => [],
    });
    const remember = { kind: "remember", note: "x" } as const;
    await expect(gate({ agent: "human", action: remember })).resolves.toEqual({
      decision: "allow",
      rule: "human_any/0",
    });
    for (const agent of ["writer", "boom"]) {
      await expect(gate({ agent, action: remember })).resolves.toEqual({
        decision: "deny",
        rule: "rules_error/0",
      });
    }
    err.mockRestore();
  });
});
