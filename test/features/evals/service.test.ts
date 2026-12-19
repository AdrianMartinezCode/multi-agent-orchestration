// The evals service every surface shares (ADR 0162): startRun returns the run id
// at once, getRun gives the grid, listRuns the rows. Fake ports, a real store.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";
import {
  createEvalsService,
  type EvalsService,
} from "../../../src/features/evals/app/service.ts";
import type { EvalCase } from "../../../src/features/evals/domain/case.ts";

let db: ReturnType<typeof openDatabase>;
let service: EvalsService;
let release: () => void;
let ids = 0;

const aCase = (target: string, id: string, trials = 2): EvalCase => ({
  target,
  id,
  file: `agents/${target}/evals/regression/${id}.md`,
  suite: "regression",
  heldout: false,
  trials,
  workspace: { kind: "fixture", name: "small-ts" },
  checks: [{ dim: "success", kind: "state", state: "completed" }],
  judge: [],
  input: "Do it.",
});

beforeEach(() => {
  db = openDatabase(":memory:");
  ids = 0;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  service = createEvalsService({
    store: new SqliteEvals(db),
    clock: { now: () => Date.parse("2026-12-19T10:00:00.000Z") },
    ids: { shortId: () => `id${ids++}` },
    git: {
      version: () => ({ sha: "abc1234", dirty: false }),
      changedFiles: async () => [],
    },
    workspaces: {
      create: async (r) => ({
        path: `/ws/${r.runId}/${r.caseId}`,
        baseSha: "b",
      }),
      cleanup: async () => {},
    },
    tasks: {
      create: async () => ({ id: `t_${ids++}` }),
      waitFinal: async () => {
        await gate;
        return { state: "completed", result: "done", costUsd: 0.1 };
      },
      cancel: async () => {},
      workdir: () => null,
    },
    commands: { run: async () => ({ allowed: true, exitCode: 0, output: "" }) },
    cases: () => [aCase("builder", "one"), aCase("reviewer", "two", 1)],
  });
});
afterEach(() => db.close());

describe("evals service", () => {
  it("startRun returns the run id at once and getRun follows the run", async () => {
    const started = service.startRun("builder", { createdBy: "human" });
    if ("error" in started) throw new Error(started.error);
    expect(started.runId).toMatch(/^e_/);
    expect(service.getRun(started.runId)?.run.status).toBe("running");
    release();
    await started.done;
    const view = service.getRun(started.runId);
    expect(view?.run.status).toBe("completed");
    expect(view?.cases[0]).toMatchObject({ caseId: "one", n: 2, c: 2 });
    expect(view?.passAt1).toBe(1);
  });

  it("listRuns gives the runs, of one target when named", async () => {
    release();
    const a = service.startRun("builder", { createdBy: "human" });
    const b = service.startRun("reviewer", { createdBy: "human" });
    if ("error" in a || "error" in b) throw new Error("no start");
    await Promise.all([a.done, b.done]);
    expect(
      service
        .listRuns()
        .map((r) => r.target)
        .sort(),
    ).toEqual(["builder", "reviewer"]);
    expect(service.listRuns("reviewer").map((r) => r.id)).toEqual([b.runId]);
  });

  it("a run with a ref reads its cases from the ref and the store keeps the ref, the commit and the tree", async () => {
    release();
    const withRef = createEvalsService({
      store: new SqliteEvals(db),
      clock: { now: () => Date.parse("2026-12-19T10:00:00.000Z") },
      ids: { shortId: () => `ref${ids++}` },
      git: {
        version: () => ({ sha: "abc1234", dirty: false }),
        changedFiles: async () => [],
      },
      workspaces: {
        create: async (r) => ({ path: `/ws/${r.runId}`, baseSha: "b" }),
        cleanup: async () => {},
      },
      tasks: {
        create: async () => ({ id: `t_${ids++}` }),
        waitFinal: async () => ({ state: "completed", result: "", costUsd: 0 }),
        cancel: async () => {},
        workdir: () => null,
      },
      commands: {
        run: async () => ({ allowed: true, exitCode: 0, output: "" }),
      },
      cases: () => [],
      casesAt: () => ({
        cases: [aCase("builder", "on-branch", 1)],
        sha: "branchsha",
        tree: "branchtree",
      }),
    });
    const started = withRef.startRun("builder", {
      createdBy: "eval-lead",
      ref: "agent/designer",
    });
    if ("error" in started) throw new Error(started.error);
    await started.done;
    expect(withRef.getRun(started.runId)?.run).toMatchObject({
      ref: "agent/designer",
      gitSha: "branchsha",
      tree: "branchtree",
    });
  });

  it("getRun is null for an unknown run", () => {
    expect(service.getRun("e_nope")).toBeNull();
  });

  it("refuses a target without cases, and options that make no sense", () => {
    expect(service.startRun("nobody", { createdBy: "human" })).toEqual({
      error: "no regression cases for nobody",
    });
    for (const bad of [
      { trials: 0 },
      { trials: 2.5 },
      { trials: 51 },
      { budgetUsd: 0 },
      { budgetUsd: -1 },
      { budgetUsd: Number.NaN },
      { suite: "everything" as never },
    ]) {
      const out = service.startRun("builder", { createdBy: "human", ...bad });
      expect(out, JSON.stringify(bad)).toHaveProperty("error");
    }
    expect(service.listRuns()).toEqual([]);
  });
});
