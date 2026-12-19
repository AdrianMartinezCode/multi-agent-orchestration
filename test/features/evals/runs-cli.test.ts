// `pnpm cli evals runs | show | run` (ADR 0162 §6) on a small project with two
// stored runs. `run` itself starts a real run through the task service, so here
// it is checked only where it refuses.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import type { EvalRunView } from "../../../src/contract/evals.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";
import { main } from "../../../src/main/cli-main.ts";

let root: string;

const put = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "evals-runs-cli-"));
  put(
    join(root, "agents", "a", "agent.md"),
    "---\nmodel: default\ncan_message: []\n---\nYou are a.\n",
  );
  const db = openDatabase(join(root, "data", "agents.db"));
  const store = new SqliteEvals(db);
  const base = {
    suite: "regression",
    kind: "regression" as const,
    gitSha: "abc1234def",
    dirty: false,
    trials: 2,
    createdBy: "human",
    pid: null,
    host: null,
  };
  store.createRun({
    ...base,
    id: "e_1",
    target: "a",
    status: "completed",
    costUsd: 0.5,
    dirty: true,
    startedAt: "2026-12-19T09:00:00.000Z",
    endedAt: "2026-12-19T09:30:00.000Z",
  });
  store.createRun({
    ...base,
    id: "e_2",
    target: "b",
    status: "running",
    costUsd: 0,
    startedAt: "2026-12-19T10:00:00.000Z",
    endedAt: null,
  });
  let n = 0;
  const add = (
    trial: number,
    taskId: string,
    dimension: string,
    verdict: "pass" | "fail",
    o: { value?: number; reason?: string; grader?: string } = {},
  ) =>
    store.addResult({
      id: `er_${n++}`,
      runId: "e_1",
      caseId: "add-slugify",
      trial,
      taskId,
      dimension,
      verdict,
      value: o.value ?? null,
      grader: o.grader ?? "code:state",
      reason: o.reason ?? "ok",
      createdAt: "2026-12-19T09:10:00.000Z",
      judgeModel: null,
      resultHash: null,
    });
  add(1, "t_1", "success", "pass");
  add(1, "t_1", "policy", "pass", { value: 2, grader: "code:policy" });
  add(1, "t_1", "trial", "pass", { value: 0.2, grader: "runner" });
  add(2, "t_2", "success", "fail", {
    reason: "task failed, expected completed",
  });
  add(2, "t_2", "policy", "pass", { value: 0, grader: "code:policy" });
  add(2, "t_2", "trial", "fail", {
    value: 0.3,
    grader: "runner",
    reason: "success did not pass",
  });
  db.close();
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(
    [
      ...args,
      "--db",
      join(root, "data", "agents.db"),
      "--agents",
      join(root, "agents"),
    ],
    { out: (l) => out.push(l), err: (l) => err.push(l) },
  );
  return { code, out, err };
}

describe("cli evals runs", () => {
  it("lists runs newest first with target, suite, status, cost and who started it", async () => {
    const { code, out } = await cli("evals", "runs");
    expect(code).toBe(0);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatch(/^e_2\s+b\s+regression\s+running\s+\$0\.00/);
    expect(out[1]).toMatch(/^e_1\s+a\s+regression\s+completed\s+\$0\.50/);
    expect(out[1]).toMatch(/human/);
  });

  it("lists one target's runs when named, and says so when it has none", async () => {
    expect((await cli("evals", "runs", "a")).out).toHaveLength(1);
    expect((await cli("evals", "runs", "zzz")).out).toEqual(["no runs"]);
  });
});

describe("cli evals show", () => {
  it("prints the grid with verdicts, reasons, tasks and costs", async () => {
    const { code, out } = await cli("evals", "show", "e_1");
    expect(code).toBe(0);
    const text = out.join("\n");
    expect(out[0]).toMatch(/^e_1\s+a\s+regression\s+completed/);
    expect(text).toMatch(/abc1234 \(dirty\)/);
    expect(text).toMatch(/pass@1 50%/);
    expect(text).toMatch(/add-slugify/);
    expect(text).toMatch(/1\s+pass\s+t_1\s+\$0\.20/);
    expect(text).toMatch(/2\s+fail\s+t_2\s+\$0\.30/);
    expect(text).toMatch(/success: task failed, expected completed/);
    expect(text).not.toMatch(/NaN|undefined/);
  });

  it("shows the policy rate with the denials of each task beside it", async () => {
    const text = (await cli("evals", "show", "e_1")).out.join("\n");
    expect(text).toMatch(/policy 2\/2 100%/);
    expect(text).toMatch(/denials 2 \(1\.0 per task\)/);
    // The denials of each task sit on its trial line.
    expect(text).toMatch(/1\s+pass\s+t_1\s+\$0\.20\s+denials 2/);
    expect(text).toMatch(/2\s+fail\s+t_2\s+\$0\.30\s+denials 0/);
  });

  it("--json prints the view", async () => {
    const { out } = await cli("evals", "show", "e_1", "--json");
    const view = JSON.parse(out.join("\n")) as EvalRunView;
    expect(view.run.id).toBe("e_1");
    expect(view.cases[0]?.trials).toHaveLength(2);
  });

  it("fails for an unknown run", async () => {
    const { code, err } = await cli("evals", "show", "e_nope");
    expect(code).toBe(1);
    expect(err.join("\n")).toMatch(/no run e_nope/);
  });
});

describe("cli evals usage", () => {
  it("rejects a missing target or run id and unknown subcommands with exit 2", async () => {
    expect((await cli("evals", "run")).code).toBe(2);
    expect((await cli("evals", "show")).code).toBe(2);
    expect((await cli("evals", "other")).code).toBe(2);
  });

  it("rejects bad --trials, --budget and --suite before starting anything", async () => {
    for (const flags of [
      ["--trials", "0"],
      ["--trials", "x"],
      ["--budget", "-1"],
      ["--budget", "lots"],
      ["--suite", "everything"],
    ]) {
      const { code, err } = await cli("evals", "run", "a", ...flags);
      expect(code, flags.join(" ")).toBe(2);
      expect(err.join("\n")).toMatch(/--(trials|budget|suite)/);
    }
  });
});
