// run_eval, get_eval_run and list_eval_runs on /mcp/external (ADR 0162 §6). An
// outside caller starts runs only when the human granted it what it already
// grants for approvals (`pnpm cli external grant <name>`, ADR 0093).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteStore } from "../../../src/adapters/sqlite/sqlite-store.ts";
import type { TaskServiceDeps } from "../../../src/core/app/task-service.ts";
import { evalsExternal } from "../../../src/features/evals/adapters/mcp.ts";
import { SAMPLE_MAX_ITEMS } from "../../../src/features/evals/app/sample.ts";
import type { EvalsService } from "../../../src/features/evals/app/service.ts";
import type { RunRecord } from "../../../src/features/evals/domain/run-view.ts";
import { registry } from "../../../src/features/registry.ts";

let root: string;
let store: SqliteStore;
let started: { target: string; opts: Record<string, unknown> }[];
let sampled: Record<string, unknown>[];

const RUN: RunRecord = {
  id: "e_1",
  target: "builder",
  suite: "regression",
  kind: "regression",
  gitSha: null,
  dirty: false,
  trials: 1,
  status: "running",
  costUsd: 0,
  createdBy: "external:term",
  startedAt: "2026-12-19T10:00:00.000Z",
  endedAt: null,
  pid: null,
  host: null,
};

const fake: EvalsService = {
  startRun(target, opts) {
    started.push({ target, opts });
    return target === "nobody"
      ? { error: "no regression cases for nobody" }
      : {
          runId: "e_1",
          done: Promise.resolve({} as never),
          cancel: () => {},
        };
  },
  getRun: (id) =>
    id === "e_1"
      ? ({
          run: RUN,
          cases: [],
          policy: { n: 0 },
        } as never)
      : null,
  listRuns: (target) => (target === "other" ? [] : [RUN]),
  async judgeSample(opts) {
    sampled.push(opts);
    return {
      judged: 0,
      cached: 0,
      unknown: 0,
      costUsd: 0,
      capped: false,
      created: 0,
      limited: false,
    };
  },
};

const part = evalsExternal(() => fake);
const tool = (name: string) => {
  const t = part.tools.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};
const deps = () => ({ store }) as unknown as TaskServiceDeps;
const call = (caller: string, name: string, args: Record<string, unknown>) =>
  tool(name).call(deps(), caller, args, "");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "evals-external-"));
  store = new SqliteStore(join(root, "agents.db"));
  started = [];
  sampled = [];
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

describe("run_eval", () => {
  it("starts a run for a granted caller and returns its id at once", async () => {
    store.externals.add("term", { canApprove: true });
    const out = await call("external:term", "run_eval", {
      target: "builder",
      suite: "capability",
      trials: 2,
    });
    expect(out).toMatchObject({ run_id: "e_1", status: "running" });
    expect(started).toEqual([
      {
        target: "builder",
        opts: { suite: "capability", trials: 2, createdBy: "external:term" },
      },
    ]);
  });

  it("refuses a caller the human did not grant, and starts nothing", async () => {
    store.externals.add("term");
    await expect(
      call("external:term", "run_eval", { target: "builder" }),
    ).rejects.toThrow(/pnpm cli external grant term/);
    await expect(
      call("human", "run_eval", { target: "builder" }),
    ).rejects.toThrow(/may not start/);
    expect(started).toEqual([]);
  });

  it("follows the grant on each call", async () => {
    store.externals.add("term", { canApprove: true });
    await call("external:term", "run_eval", { target: "builder" });
    store.externals.setCanApprove("term", false);
    await expect(
      call("external:term", "run_eval", { target: "builder" }),
    ).rejects.toThrow(/may not start/);
    expect(started).toHaveLength(1);
  });

  it("is offered only to granted callers", () => {
    store.externals.add("term");
    store.externals.add("boss", { canApprove: true });
    const offered = (caller: string) =>
      tool("run_eval").offered?.(deps(), caller) ?? true;
    expect(offered("external:term")).toBe(false);
    expect(offered("external:boss")).toBe(true);
  });

  it("never lets an outside caller choose the budget or the held-out suite", async () => {
    store.externals.add("term", { canApprove: true });
    expect(tool("run_eval").inputSchema).toMatchObject({
      properties: { suite: { enum: ["regression", "capability"] } },
    });
    expect(
      Object.keys(tool("run_eval").inputSchema.properties as object),
    ).toEqual(["target", "suite", "trials"]);
    await expect(
      call("external:term", "run_eval", {
        target: "builder",
        suite: "holdout",
      }),
    ).rejects.toThrow(/suite/);
    await call("external:term", "run_eval", {
      target: "builder",
      budget_usd: 500,
    });
    expect(started[0]?.opts).not.toHaveProperty("budgetUsd");
  });

  it("tells why a run did not start", async () => {
    store.externals.add("term", { canApprove: true });
    await expect(
      call("external:term", "run_eval", { target: "nobody" }),
    ).rejects.toThrow("no regression cases for nobody");
    await expect(call("external:term", "run_eval", {})).rejects.toThrow(
      /target/,
    );
    await expect(
      call("external:term", "run_eval", { target: "builder", trials: "many" }),
    ).rejects.toThrow(/trials/);
  });
});

describe("judge_sample", () => {
  it("starts the sample for a granted caller and answers at once", async () => {
    store.externals.add("term", { canApprove: true });
    const out = await call("external:term", "judge_sample", {
      target: "scout",
      since: "2026-12-01",
    });
    expect(out).toMatchObject({ status: "running" });
    expect(sampled).toEqual([
      { target: "scout", since: "2026-12-01T00:00:00.000Z" },
    ]);
  });

  it("refuses a caller the human did not grant, and judges nothing", async () => {
    store.externals.add("term");
    await expect(call("external:term", "judge_sample", {})).rejects.toThrow(
      /pnpm cli external grant term/,
    );
    expect(sampled).toEqual([]);
  });

  it("is offered only to granted callers, and refuses a bad since", async () => {
    store.externals.add("term");
    store.externals.add("boss", { canApprove: true });
    const offered = (caller: string) =>
      tool("judge_sample").offered?.(deps(), caller) ?? true;
    expect(offered("external:term")).toBe(false);
    expect(offered("external:boss")).toBe(true);
    await expect(
      call("external:boss", "judge_sample", { since: "last week" }),
    ).rejects.toThrow(/since/);
  });

  it("says what one call costs at most", () => {
    expect(tool("judge_sample").description).toContain("(at most $5 a call)");
  });

  it("says how many judge tasks one call makes, and to wait before calling again", () => {
    expect(tool("judge_sample").description).toContain(
      `at most ${SAMPLE_MAX_ITEMS} new judge tasks a call. For the rest, call again once this call's verdicts have landed: a call made while one is still judging judges the same items twice.`,
    );
  });
});

describe("get_eval_run and list_eval_runs", () => {
  it("read runs for any outside caller, and are offered to all", async () => {
    store.externals.add("term");
    expect(tool("get_eval_run").offered).toBeUndefined();
    expect(tool("list_eval_runs").offered).toBeUndefined();
    expect(
      await call("external:term", "get_eval_run", { run_id: "e_1" }),
    ).toMatchObject({ run: { id: "e_1" } });
    expect(await call("external:term", "list_eval_runs", {})).toEqual({
      runs: [RUN],
    });
    expect(
      await call("external:term", "list_eval_runs", { target: "other" }),
    ).toEqual({ runs: [] });
  });

  it("gives an outside caller only the totals of a held-out run", async () => {
    const heldOut = {
      run: { ...RUN, suite: "holdout" },
      passAt1: 0.5,
      passHatK: 0.25,
      skipped: 1,
      costUsd: 0.4,
      policy: {
        n: 1,
        rate: 0.9,
        denials: [{ caseId: "secret", taskId: "t_9" }],
      },
      cases: [
        { caseId: "secret", trials: [{ taskId: "t_9", reasons: ["why"] }] },
      ],
    };
    const redacting = evalsExternal(() => ({
      ...fake,
      getRun: () => heldOut as never,
    }));
    const get = redacting.tools.find((x) => x.name === "get_eval_run");
    const out = await get?.call(deps(), "external:term", { run_id: "e_1" }, "");
    expect(out).toEqual({
      run: heldOut.run,
      passAt1: 0.5,
      passHatK: 0.25,
      skipped: 1,
      costUsd: 0.4,
      policyRate: 0.9,
      heldOut: true,
    });
    expect(JSON.stringify(out)).not.toMatch(/secret|t_9|why/);
  });

  it("says a run is not there", async () => {
    await expect(
      call("external:term", "get_eval_run", { run_id: "e_nope" }),
    ).rejects.toThrow(/no run e_nope/);
    await expect(call("external:term", "get_eval_run", {})).rejects.toThrow(
      /run_id/,
    );
  });
});

describe("registration", () => {
  it("the evals feature adds its tools to /mcp/external", () => {
    for (const name of [
      "run_eval",
      "get_eval_run",
      "list_eval_runs",
      "judge_sample",
    ]) {
      expect(registry.external.get(name)?.feature).toBe("evals");
    }
  });
});
