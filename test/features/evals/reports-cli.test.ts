// `pnpm cli evals report` and `evals reports` (ADR 0173, E7) through main() on a
// temp database: the reporter of a report made here is the human.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { main } from "../../../src/main/cli-main.ts";
import { AGENTS } from "../../definitions.ts";
import { seedTask } from "../../support/seed-task.ts";

const agentsDir = AGENTS;

let root: string;
let dbFile: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "evals-reports-cli-"));
  dbFile = join(root, "agents.db");
  const store = new SqliteDatabase(dbFile);
  for (const id of ["t_1", "t_2"]) {
    seedTask(store.tasks, {
      id,
      agent: "builder",
      requestedBy: "human",
      input: "Add slugify",
    });
  }
  seedTask(store.tasks, {
    id: "t_trial",
    agent: "builder",
    requestedBy: "evals:e_1",
    input: "Add slugify",
  });
  store.close();
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main([...args, "--db", dbFile, "--agents", agentsDir], {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return { code, out, err };
}

/** Reads the database after the command closed it. */
function rows() {
  const store = new SqliteDatabase(dbFile);
  try {
    const reports = store.evalReports.list({});
    return {
      reports,
      tasks: Object.fromEntries(
        reports.flatMap((r) =>
          r.investigationTask === null
            ? []
            : [[r.investigationTask, store.tasks.get(r.investigationTask)]],
        ),
      ),
    };
  } finally {
    store.close();
  }
}

describe("cli evals report", () => {
  it("opens a report with the human as reporter, naming the tasks and what was expected", async () => {
    const { code, out } = await cli(
      "evals",
      "report",
      "builder",
      "--task",
      "t_1",
      "--task",
      "t_2",
      "--kind",
      "suspicious",
      "--expected",
      "Tests run first",
      "It skipped the tests",
    );
    expect(code).toBe(0);
    const [row, ...more] = rows().reports;
    expect(more).toEqual([]);
    expect(row).toMatchObject({
      target: "builder",
      tasks: ["t_1", "t_2"],
      kind: "suspicious",
      what: "It skipped the tests",
      expected: "Tests run first",
      reporter: "human",
      fromTask: null,
      replyThread: null,
      status: "open",
    });
    expect(out[0]).toMatch(new RegExp(`^${row?.id} +open`));
  });

  it("starts an investigation for a bug and prints its task", async () => {
    const { code, out } = await cli(
      "evals",
      "report",
      "builder",
      "--kind",
      "bug",
      "It committed without tests",
    );
    expect(code).toBe(0);
    const { reports, tasks } = rows();
    const row = reports[0];
    expect(row).toMatchObject({ reporter: "human", status: "investigating" });
    expect(tasks[row?.investigationTask as string]).toMatchObject({
      agent: "eval-lead",
      requestedBy: "human",
      budgetUsd: 3,
    });
    expect(out[0]).toContain(row?.investigationTask as string);
  });

  it("needs a target, --kind and what; refuses a bad kind", async () => {
    expect((await cli("evals", "report", "builder", "x")).code).toBe(2);
    expect(
      (await cli("evals", "report", "--kind", "bug", "only what")).code,
    ).toBe(2);
    expect(
      (await cli("evals", "report", "builder", "--kind", "nope", "x")).code,
    ).toBe(2);
    expect(rows().reports).toEqual([]);
  });

  it("exits 1 with the reason for an unknown target, unknown task and trial task", async () => {
    const target = await cli("evals", "report", "nobody", "--kind", "bug", "x");
    expect(target.code).toBe(1);
    expect(target.err.join("\n")).toMatch(/no agent or team nobody/);
    const missing = await cli(
      "evals",
      "report",
      "builder",
      "--task",
      "t_missing",
      "--kind",
      "bug",
      "x",
    );
    expect(missing.code).toBe(1);
    expect(missing.err.join("\n")).toMatch(/no task t_missing/);
    const trial = await cli(
      "evals",
      "report",
      "builder",
      "--task",
      "t_trial",
      "--kind",
      "bug",
      "x",
    );
    expect(trial.code).toBe(1);
    expect(trial.err.join("\n")).toMatch(/eval run/);
    expect(rows().reports).toEqual([]);
  });
});

describe("cli evals reports", () => {
  beforeEach(async () => {
    await cli("evals", "report", "builder", "--kind", "suspicious", "first");
    await cli("evals", "report", "reviewer", "--kind", "other", "second");
  });

  it("lists reports newest first with target, kind, status and reporter", async () => {
    const { code, out } = await cli("evals", "reports");
    expect(code).toBe(0);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatch(/^rp_\S+ +reviewer +other +open +human/);
    expect(out[0]).toContain("second");
    expect(out[1]).toMatch(/^rp_\S+ +builder +suspicious +open +human/);
  });

  it("filters by --target and --status and says when there are none", async () => {
    expect(
      (await cli("evals", "reports", "--target", "builder")).out,
    ).toHaveLength(1);
    expect((await cli("evals", "reports", "--status", "closed")).out).toEqual([
      "no reports",
    ]);
    const bad = await cli("evals", "reports", "--status", "weird");
    expect(bad.code).toBe(2);
  });

  it("--json prints { reports } as views", async () => {
    const { out } = await cli("evals", "reports", "--json");
    const body = JSON.parse(out.join("\n")) as {
      reports: { target: string; reporter: string; verdict: unknown }[];
    };
    expect(body.reports.map((r) => r.target)).toEqual(["reviewer", "builder"]);
    expect(body.reports[0]).toMatchObject({ reporter: "human", verdict: null });
  });
});
