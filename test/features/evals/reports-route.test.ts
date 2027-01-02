// GET /api/evals/reports, GET /api/evals/reports/:id and POST /api/evals/reports
// (ADR 0173, E7): the inbox as the page will read it, and a person's way to
// open a report. The reporter of a POST is the human.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { systemIds } from "../../../src/adapters/out/system/ids.ts";
import type { EvalReportView } from "../../../src/contract/evals.ts";
import type { Report as ReportRecord } from "../../../src/features/evals/domain/model/report.ts";
import { systemClock } from "../../clock.ts";
import { AGENTS } from "../../definitions.ts";
import { prolog } from "../../prolog.ts";
import { createApp } from "../../support/app.ts";
import { seedTask } from "../../support/seed-task.ts";

const TOKEN = "test-token";
const BASE = "http://127.0.0.1:7777";
const auth = { authorization: `Bearer ${TOKEN}` };
const agentsDir = AGENTS;

let root: string;
let store: SqliteDatabase;
let app: Hono;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "evals-reports-route-"));
  store = new SqliteDatabase(join(root, "agents.db"));
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir,
    token: TOKEN,
    port: 7777,
    ...prolog(agentsDir),
  });
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const get = (path: string) => app.request(`${BASE}${path}`, { headers: auth });
const post = (body: unknown) =>
  app.request(`${BASE}/api/evals/reports`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

function row(id: string, o: Partial<ReportRecord> = {}): ReportRecord {
  return {
    id,
    target: "builder",
    tasks: [],
    kind: "suspicious",
    what: `what ${id}`,
    expected: null,
    reporter: "human",
    signal: null,
    fromTask: null,
    replyThread: null,
    status: "open",
    investigationTask: null,
    verdict: null,
    severity: null,
    summary: null,
    createdAt: "2026-12-19T10:00:00.000Z",
    closedAt: null,
    ...o,
  };
}

describe("GET /api/evals/reports", () => {
  it("answers { reports } newest first with the view shape", async () => {
    store.evalReports.add(
      row("rp_1", { createdAt: "2026-12-18T10:00:00.000Z" }),
    );
    store.evalReports.add(
      row("rp_2", {
        target: "reviewer",
        tasks: ["t_1"],
        kind: "bug",
        expected: "tests run",
        reporter: "builder",
        status: "closed",
        investigationTask: "t_inv",
        verdict: "confirmed",
        severity: "high",
        summary: "skipped tests",
        createdAt: "2026-12-19T10:00:00.000Z",
        closedAt: "2026-12-19T12:00:00.000Z",
      }),
    );
    const res = await get("/api/evals/reports");
    expect(res.status).toBe(200);
    const { reports } = (await res.json()) as { reports: EvalReportView[] };
    expect(reports.map((r) => r.id)).toEqual(["rp_2", "rp_1"]);
    expect(reports[0]).toEqual({
      id: "rp_2",
      target: "reviewer",
      tasks: ["t_1"],
      kind: "bug",
      what: "what rp_2",
      expected: "tests run",
      reporter: "builder",
      status: "closed",
      investigation_task: "t_inv",
      verdict: {
        verdict: "confirmed",
        severity: "high",
        summary: "skipped tests",
        closed_at: "2026-12-19T12:00:00.000Z",
      },
      created_at: "2026-12-19T10:00:00.000Z",
    });
    expect(reports[1]).toMatchObject({
      expected: null,
      investigation_task: null,
      verdict: null,
    });
  });

  it("filters by target and status and caps with limit, 50 by default", async () => {
    for (let i = 0; i < 52; i++) {
      store.evalReports.add(
        row(`rp_${String(i).padStart(2, "0")}`, {
          createdAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
        }),
      );
    }
    store.evalReports.add(
      row("rp_other", { target: "reviewer", status: "closed" }),
    );
    const all = (await (await get("/api/evals/reports")).json()) as {
      reports: unknown[];
    };
    expect(all.reports).toHaveLength(50);
    const some = (await (
      await get("/api/evals/reports?target=builder&status=open&limit=2")
    ).json()) as { reports: EvalReportView[] };
    expect(some.reports.map((r) => r.id)).toEqual(["rp_51", "rp_50"]);
    const closed = (await (
      await get("/api/evals/reports?status=closed")
    ).json()) as { reports: EvalReportView[] };
    expect(closed.reports.map((r) => r.id)).toEqual(["rp_other"]);
  });

  it("refuses a bad status or limit", async () => {
    expect((await get("/api/evals/reports?status=weird")).status).toBe(400);
    expect((await get("/api/evals/reports?limit=0")).status).toBe(400);
    expect((await get("/api/evals/reports?limit=x")).status).toBe(400);
  });
});

describe("GET /api/evals/reports/:id", () => {
  it("answers one report as its view, and 404 for an unknown id", async () => {
    store.evalReports.add(row("rp_1"));
    const res = await get("/api/evals/reports/rp_1");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: "rp_1", status: "open" });
    expect((await get("/api/evals/reports/rp_nope")).status).toBe(404);
  });
});

describe("POST /api/evals/reports", () => {
  it("opens a report with the human as reporter", async () => {
    const res = await post({
      target: "builder",
      kind: "suspicious",
      what: "It looked wrong",
      expected: "Better",
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      report: EvalReportView;
      outcome: string;
    };
    expect(body.outcome).toBe("opened");
    expect(body.report).toMatchObject({
      target: "builder",
      reporter: "human",
      status: "open",
      expected: "Better",
    });
    expect(store.evalReports.get(body.report.id)).toMatchObject({
      reporter: "human",
      fromTask: null,
    });
  });

  it("starts an investigation for a bug: a task for eval-lead asked by the human", async () => {
    const res = await post({
      target: "builder",
      kind: "bug",
      what: "It committed without tests",
    });
    const { report, outcome } = (await res.json()) as {
      report: EvalReportView;
      outcome: string;
    };
    expect(outcome).toBe("investigating");
    expect(report.status).toBe("investigating");
    expect(store.tasks.get(report.investigation_task as string)).toMatchObject({
      agent: "eval-lead",
      requestedBy: "human",
      budgetUsd: 3,
    });
  });

  it("refuses a bad body, an unknown target, an unknown task and a trial task with 400", async () => {
    expect((await post("not json")).status).toBe(400);
    expect(
      (await post({ target: "builder", kind: "nope", what: "x" })).status,
    ).toBe(400);
    expect((await post({ target: "builder", kind: "bug" })).status).toBe(400);
    expect(
      (await post({ target: "nobody", kind: "bug", what: "x" })).status,
    ).toBe(400);
    expect(
      (
        await post({
          target: "builder",
          kind: "bug",
          what: "x",
          task_ids: ["t_missing"],
        })
      ).status,
    ).toBe(400);
    seedTask(store.tasks, {
      id: "t_trial",
      agent: "builder",
      requestedBy: "evals:e_1",
      input: "x",
    });
    const trial = await post({
      target: "builder",
      kind: "bug",
      what: "x",
      task_ids: ["t_trial"],
    });
    expect(trial.status).toBe(400);
    expect(((await trial.json()) as { error: string }).error).toMatch(
      /eval run/,
    );
    expect(store.evalReports.list({})).toEqual([]);
  });
});
