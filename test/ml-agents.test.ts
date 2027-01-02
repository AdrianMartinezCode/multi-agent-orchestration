// The ML agents' own rules (ADR 0087), on the real agents/ folder: the
// held-out set stays with the model-evaluator, each writer keeps to its
// area, and only the planner hands work on.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FsAgentFolderReader as Agent } from "../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import type { Action } from "../src/core/gate/domain/model/action.ts";
import type { GateInput } from "../src/core/gate/domain/model/gate-input.ts";
import { AGENTS } from "./definitions.ts";
import { prolog } from "./prolog.ts";

const WORK = "/home/u/work/repo";
const HELDOUT = "/home/u/ml-heldout/books/test/labels.json";
const STORE = "/home/u/ml-store/books/runs/r1/metrics.json";

const { gate } = prolog(AGENTS);
const spec = (id: string) => new Agent({ dir: join(AGENTS, id) }).load();
const decide = (agent: string, action: Action) =>
  gate.decide({ agent, action, spec: spec(agent), workdir: WORK } as GateInput);

const tool = (name: string, input: Record<string, unknown>): Action => ({
  kind: "tool",
  tool: name,
  input,
});
const edit = (path: string) => tool("Write", { file_path: path, content: "x" });
const bash = (command: string) => tool("Bash", { command });
const task = (agent: string): Action => ({
  kind: "create_task",
  agent,
  input: "do it",
});

const WRITERS: [string, string][] = [
  ["data-generator", "ml/data/build.py"],
  ["data-curator", "ml/curation/splits.json"],
  ["ml-engineer", "ml/model/train.py"],
  ["model-evaluator", "ml/eval/score.py"],
];
const KEPT_OUT = [
  "ml-planner",
  "data-generator",
  "data-curator",
  "ml-engineer",
  "reviewer",
];

describe("the held-out set (ADR 0087)", () => {
  it.each(KEPT_OUT)("%s may not read or search it", async (id) => {
    for (const action of [
      tool("Read", { file_path: HELDOUT }),
      tool("Grep", { pattern: "chapter", path: "/home/u/ml-heldout/books" }),
      tool("Glob", { pattern: "/home/u/ml-heldout/**/*.json" }),
      tool("LS", { path: "/home/u/ml-heldout" }),
    ]) {
      await expect(decide(id, action), JSON.stringify(action)).resolves.toEqual(
        { decision: "deny", rule: `${id}:no_heldout` },
      );
    }
  });

  it.each(KEPT_OUT)("%s still reads the store and its worktree", async (id) => {
    for (const action of [
      tool("Read", { file_path: STORE }),
      tool("Read", { file_path: "ml/model/train.py" }),
      tool("Grep", { pattern: "seed" }),
      tool("Grep", { pattern: "seed", path: "ml" }),
      tool("Grep", { pattern: "f1", path: "/home/u/ml-store/books/runs" }),
    ]) {
      await expect(decide(id, action), JSON.stringify(action)).resolves.toEqual(
        { decision: "allow", rule: "read_only_tool/1" },
      );
    }
  });

  it.each(KEPT_OUT)("%s may not search a folder that holds it", async (id) => {
    const search = (path: string) =>
      decide(id, tool("Grep", { pattern: "chapter", path }));
    await expect(search("/home/u")).resolves.toEqual({
      decision: "deny",
      rule: `${id}:search_scope`,
    });
    // The rule on saved tokens may answer first for the whole disk (ADR 0195).
    await expect(search("/")).resolves.toMatchObject({ decision: "deny" });
  });

  it("the engineer may not name it in a command", async () => {
    await expect(
      decide(
        "ml-engineer",
        bash(
          "uv run python -m ml.model.predict --docs /home/u/ml-heldout/books",
        ),
      ),
    ).resolves.toEqual({ decision: "deny", rule: "ml-engineer:no_heldout" });
    await expect(
      decide("ml-engineer", bash("uv run python -m ml.model.train --seed 1")),
    ).resolves.toEqual({ decision: "allow", rule: "bash_allowed/2" });
    await expect(
      decide("ml-engineer", bash(".venv/bin/python -m ml.model.train")),
    ).resolves.toEqual({ decision: "allow", rule: "bash_allowed/2" });
    await expect(
      decide("ml-engineer", bash(".venv/bin/python x.py /home/u/ml-heldout")),
    ).resolves.toEqual({ decision: "deny", rule: "ml-engineer:no_heldout" });
  });

  it("the evaluator reads it only with the human's approval", async () => {
    await expect(
      decide("model-evaluator", tool("Read", { file_path: HELDOUT })),
    ).resolves.toEqual({
      decision: "ask",
      rule: "model-evaluator:heldout_needs_approval",
    });
    await expect(
      decide(
        "model-evaluator",
        bash(
          "uv run python -m ml.eval.milestone --heldout /home/u/ml-heldout/books",
        ),
      ),
    ).resolves.toEqual({
      decision: "ask",
      rule: "model-evaluator:heldout_needs_approval",
    });
    await expect(
      decide("model-evaluator", tool("Read", { file_path: STORE })),
    ).resolves.toEqual({ decision: "allow", rule: "read_only_tool/1" });
  });
});

describe("one writer per area (ADR 0087)", () => {
  it.each(WRITERS)("%s edits only its own area and runs/", async (id, own) => {
    for (const path of [own, "runs/t1/notes.md"]) {
      await expect(decide(id, edit(path)), path).resolves.toEqual({
        decision: "allow",
        rule: "edit_in_workspace/2",
      });
    }
    const others = WRITERS.map(([, p]) => p).filter((p) => p !== own);
    for (const path of [...others, "src/app.py", "ml/datax/a.py"]) {
      await expect(decide(id, edit(path)), path).resolves.toEqual({
        decision: "deny",
        rule: `${id}:own_area`,
      });
    }
  });

  it.each(WRITERS)("%s commits only with the repo's hooks", async (id) => {
    await expect(decide(id, bash('git commit -m "feat: x"'))).resolves.toEqual({
      decision: "allow",
      rule: "bash_allowed/2",
    });
    await expect(decide(id, bash("git commit -nm x"))).resolves.toEqual({
      decision: "deny",
      rule: "team:ml:no_verify_skip",
    });
  });

  it.each(WRITERS)("%s hands no task on", async (id) => {
    await expect(decide(id, task("ml-engineer"))).resolves.toEqual({
      decision: "deny",
      rule: `${id}:no_delegation`,
    });
  });
});

describe("the ML planner (ADR 0087)", () => {
  it("hands steps only to the ML agents, the reviewer and the researcher", async () => {
    for (const to of [
      "data-generator",
      "data-curator",
      "ml-engineer",
      "model-evaluator",
      "reviewer",
      "researcher",
    ]) {
      await expect(decide("ml-planner", task(to)), to).resolves.toMatchObject({
        decision: "allow",
      });
    }
    await expect(decide("ml-planner", task("builder"))).resolves.toEqual({
      decision: "deny",
      rule: "ml-planner:ml_agents_only",
    });
  });

  it("writes only its plan under runs/", async () => {
    await expect(
      decide("ml-planner", edit("runs/t1/PLAN.md")),
    ).resolves.toEqual({ decision: "allow", rule: "edit_in_workspace/2" });
    await expect(decide("ml-planner", edit("ml/model/a.py"))).resolves.toEqual({
      decision: "deny",
      rule: "ml-planner:plan_only",
    });
  });
});
