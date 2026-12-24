// The reports inbox: one service behind every trigger (ADR 0171, E7 piece 1).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import { EVALS_MIGRATION_V24 } from "../../../src/features/evals/adapters/migration.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";
import {
  closeReport,
  openReport,
  parseCloseReport,
  parseReport,
  type ReportDeps,
  type ReportInput,
  reportView,
} from "../../../src/features/evals/app/reports.ts";
import type { ReportRecord } from "../../../src/features/evals/ports/store.ts";

type Db = ReturnType<typeof openDatabase>;
let db: Db;
let store: SqliteEvals;
let now = Date.parse("2026-12-19T10:00:00.000Z");
let n = 0;
const starts: ReportRecord[] = [];
const delivered: { thread: string; message: string }[] = [];

const deps = (over: Partial<ReportDeps> = {}): ReportDeps => ({
  store,
  ids: { uuid: () => `id${++n}` },
  clock: { now: () => now },
  knownTarget: (t) => ["builder", "reviewer", "team:dev"].includes(t),
  startInvestigation: (r) => {
    starts.push(r);
    return { taskId: `t_inv${starts.length}` };
  },
  deliver: (thread, message) => delivered.push({ thread, message }),
  ...over,
});

const input = (o: Partial<ReportInput> = {}): ReportInput => ({
  target: "builder",
  tasks: [],
  kind: "suspicious",
  what: "it ran the tests after the commit",
  reporter: "human",
  ...o,
});

const task = (
  id: string,
  requestedBy: string,
  parent: string | null = null,
  state = "completed",
) =>
  db
    .prepare(
      `INSERT INTO tasks (id, agent, requested_by, parent_task_id, thread, input,
                          state, cost_usd, created_at, updated_at)
       VALUES (?, 'builder', ?, ?, ?, 'x', ?, 0, ?, ?)`,
    )
    .run(
      id,
      requestedBy,
      parent,
      `task:${id}`,
      state,
      "2026-12-19T09:00:00.000Z",
      "2026-12-19T09:00:00.000Z",
    );

beforeEach(() => {
  db = openDatabase(":memory:");
  store = new SqliteEvals(db);
  now = Date.parse("2026-12-19T10:00:00.000Z");
  n = 0;
  starts.length = 0;
  delivered.length = 0;
});
afterEach(() => db.close());

describe("migration v24", () => {
  it("is version 24, creates eval_reports and runs twice", () => {
    expect(EVALS_MIGRATION_V24.version).toBe(24);
    expect(() => EVALS_MIGRATION_V24.up(db)).not.toThrow();
    const columns = (
      db.pragma("table_info(eval_reports)") as { name: string }[]
    ).map((c) => c.name);
    expect(columns).toEqual(
      expect.arrayContaining([
        "id",
        "target",
        "task_ids_json",
        "kind",
        "what",
        "expected",
        "reporter",
        "signal",
        "from_task",
        "reply_thread",
        "status",
        "investigation_task",
        "verdict",
        "severity",
        "summary",
        "created_at",
        "closed_at",
      ]),
    );
  });
});

describe("parseReport", () => {
  it("reads target, tasks, kind, what and expected", () => {
    expect(
      parseReport({
        target: " builder ",
        task_ids: ["t_1", "t_2"],
        kind: "bug",
        what: " it looped ",
        expected: "it stops",
      }),
    ).toEqual({
      action: {
        target: "builder",
        tasks: ["t_1", "t_2"],
        kind: "bug",
        what: "it looped",
        expected: "it stops",
      },
    });
  });

  it("refuses a missing target or what, an unknown kind and bad task ids", () => {
    const ok = { target: "builder", kind: "bug", what: "x" };
    expect(parseReport({ ...ok, target: "" })).toHaveProperty("error");
    expect(parseReport({ ...ok, what: " " })).toHaveProperty("error");
    expect(parseReport({ ...ok, kind: "worse" })).toHaveProperty("error");
    expect(parseReport({ ...ok, task_ids: "t_1" })).toHaveProperty("error");
    expect(parseReport({ ...ok, task_ids: [""] })).toHaveProperty("error");
    expect(parseReport({ ...ok, expected: 3 })).toHaveProperty("error");
  });
});

describe("openReport", () => {
  it("a suspicious report on a quiet target stays open and starts nothing", () => {
    const r = openReport(deps(), input());
    if ("error" in r) throw new Error(r.error);
    expect(r.outcome).toBe("opened");
    expect(r.report.status).toBe("open");
    expect(r.report.id).toMatch(/^rp_/);
    expect(starts).toEqual([]);
    expect(store.getReport(r.report.id)).toMatchObject({
      target: "builder",
      kind: "suspicious",
      reporter: "human",
      status: "open",
      investigationTask: null,
    });
  });

  it("a bug report starts one investigation and is investigating", () => {
    const r = openReport(deps(), input({ kind: "bug" }));
    if ("error" in r) throw new Error(r.error);
    expect(r.outcome).toBe("investigating");
    expect(starts).toHaveLength(1);
    expect(starts[0]?.id).toBe(r.report.id);
    expect(store.getReport(r.report.id)).toMatchObject({
      status: "investigating",
      investigationTask: "t_inv1",
    });
  });

  it.each(["bad-decision", "regression"] as const)(
    "a %s report starts an investigation",
    (kind) => {
      openReport(deps(), input({ kind }));
      expect(starts).toHaveLength(1);
    },
  );

  it("with an investigation open on the target, a new report joins it", () => {
    const first = openReport(deps(), input({ kind: "bug" }));
    const second = openReport(deps(), input({ kind: "bug", what: "again" }));
    if ("error" in first || "error" in second) throw new Error("refused");
    expect(second.outcome).toBe("joined");
    expect(starts).toHaveLength(1);
    expect(store.getReport(second.report.id)).toMatchObject({
      status: "investigating",
      investigationTask: "t_inv1",
    });
  });

  it("joins an investigation whose task is still running", () => {
    const first = openReport(deps(), input({ kind: "bug" }));
    task("t_inv1", "system", null, "working");
    const second = openReport(deps(), input({ kind: "bug", what: "again" }));
    if ("error" in first || "error" in second) throw new Error("refused");
    expect(second.outcome).toBe("joined");
    expect(starts).toHaveLength(1);
  });

  it.each(["failed", "canceled", "completed"])(
    "starts a new investigation and relinks the stale reports when the old task is %s",
    (state) => {
      const first = openReport(deps(), input({ kind: "bug" }));
      task("t_inv1", "system", null, state);
      const second = openReport(deps(), input({ kind: "bug", what: "again" }));
      if ("error" in first || "error" in second) throw new Error("refused");
      expect(second.outcome).toBe("investigating");
      expect(starts).toHaveLength(2);
      expect(store.getReport(second.report.id)?.investigationTask).toBe(
        "t_inv2",
      );
      expect(store.getReport(first.report.id)).toMatchObject({
        status: "investigating",
        investigationTask: "t_inv2",
      });
    },
  );

  it("an investigation on another target does not take the report", () => {
    openReport(deps(), input({ kind: "bug", target: "reviewer" }));
    const r = openReport(deps(), input());
    if ("error" in r) throw new Error(r.error);
    expect(r.outcome).toBe("opened");
    expect(starts).toHaveLength(1);
  });

  it("the second other report on a target within 7 days starts an investigation and takes the first", () => {
    const first = openReport(deps(), input({ kind: "other" }));
    now += 3 * 86_400_000;
    const second = openReport(deps(), input({ kind: "other", what: "again" }));
    if ("error" in first || "error" in second) throw new Error("refused");
    expect(second.outcome).toBe("investigating");
    expect(starts).toHaveLength(1);
    expect(store.getReport(first.report.id)).toMatchObject({
      status: "investigating",
      investigationTask: "t_inv1",
    });
  });

  it("a second report after 7 days is a first one again", () => {
    openReport(deps(), input({ kind: "other" }));
    now += 8 * 86_400_000;
    const second = openReport(deps(), input({ kind: "other" }));
    if ("error" in second) throw new Error(second.error);
    expect(second.outcome).toBe("opened");
    expect(starts).toEqual([]);
  });

  it("keeps the report open and says why when the investigation cannot start", () => {
    const r = openReport(
      deps({ startInvestigation: () => ({ error: "no budget" }) }),
      input({ kind: "bug" }),
    );
    if ("error" in r) throw new Error(r.error);
    expect(r.outcome).toBe("opened");
    expect(r.startError).toBe("no budget");
    expect(store.getReport(r.report.id)?.status).toBe("open");
  });

  it("refuses a task requested by an eval run, also higher up its tree", () => {
    task("t_trial", "evals:r1");
    task("t_sub", "builder", "t_trial");
    for (const id of ["t_trial", "t_sub"]) {
      const r = openReport(deps(), input({ tasks: [id] }));
      expect(r).toHaveProperty("error");
    }
    expect(store.reports({})).toEqual([]);
  });

  it("refuses a report from a task of an eval trial", () => {
    task("t_trial", "evals:r1");
    const r = openReport(deps(), input({ fromTask: "t_trial" }));
    expect(r).toHaveProperty("error");
  });

  it("refuses a task that does not exist and a target that is not known", () => {
    expect(openReport(deps(), input({ tasks: ["t_nope"] }))).toHaveProperty(
      "error",
    );
    expect(openReport(deps(), input({ target: "nobody" }))).toHaveProperty(
      "error",
    );
    expect(
      openReport(deps(), input({ target: "team:dev" })),
    ).not.toHaveProperty("error");
  });

  it("keeps the cited tasks, reporter, signal, source task and reply thread", () => {
    task("t_1", "human");
    task("t_2", "human");
    const r = openReport(
      deps(),
      input({
        tasks: ["t_1", "t_2"],
        reporter: "reviewer",
        expected: "it asks first",
        signal: "dim:policy:2026-W50",
        fromTask: "t_1",
        replyThread: "task:t_1",
      }),
    );
    if ("error" in r) throw new Error(r.error);
    expect(store.getReport(r.report.id)).toMatchObject({
      tasks: ["t_1", "t_2"],
      reporter: "reviewer",
      expected: "it asks first",
      signal: "dim:policy:2026-W50",
      fromTask: "t_1",
      replyThread: "task:t_1",
    });
    expect(store.reportsFromTask("t_1").map((x) => x.id)).toEqual([
      r.report.id,
    ]);
    expect(store.reportsFromTask("t_2")).toEqual([]);
  });
});

describe("closeReport", () => {
  const verdict = {
    reportId: "",
    verdict: "one-off" as const,
    summary: "a flaky tool",
  };

  it("closing one of two linked reports closes both and tells the agent reporter", () => {
    task("t_ask", "human");
    const a = openReport(
      deps(),
      input({
        kind: "bug",
        reporter: "builder",
        fromTask: "t_ask",
        replyThread: "task:t_ask",
      }),
    );
    const b = openReport(deps(), input({ kind: "bug", what: "also this" }));
    if ("error" in a || "error" in b) throw new Error("refused");
    const closed = closeReport(deps(), { ...verdict, reportId: b.report.id });
    expect(closed).toEqual({ closed: [a.report.id, b.report.id].sort() });
    for (const id of [a.report.id, b.report.id]) {
      expect(store.getReport(id)).toMatchObject({
        status: "closed",
        verdict: "one-off",
        summary: "a flaky tool",
        closedAt: "2026-12-19T10:00:00.000Z",
      });
    }
    // Only the agent reporter hears of it, in its reply thread.
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.thread).toBe("task:t_ask");
    expect(delivered[0]?.message).toContain(a.report.id);
    expect(delivered[0]?.message).toContain("one-off");
    expect(delivered[0]?.message).toContain("a flaky tool");
  });

  it("delivers nothing to a human, system or outside reporter", () => {
    for (const reporter of ["human", "system", "external:t"]) {
      openReport(
        deps(),
        input({ kind: "bug", reporter, replyThread: "task:x" }),
      );
      const open = store.reports({ status: "investigating" })[0];
      closeReport(deps(), { ...verdict, reportId: open?.id ?? "" });
    }
    expect(delivered).toEqual([]);
  });

  it("a confirmed verdict needs a severity, and only it takes one", () => {
    const r = openReport(deps(), input({ kind: "bug" }));
    if ("error" in r) throw new Error("refused");
    const base = { reportId: r.report.id, summary: "real" };
    expect(
      closeReport(deps(), { ...base, verdict: "confirmed" }),
    ).toHaveProperty("error");
    expect(
      closeReport(deps(), { ...base, verdict: "one-off", severity: "high" }),
    ).toHaveProperty("error");
    expect(store.getReport(r.report.id)?.status).toBe("investigating");
    expect(
      closeReport(deps(), { ...base, verdict: "confirmed", severity: "high" }),
    ).toEqual({ closed: [r.report.id] });
    expect(store.getReport(r.report.id)).toMatchObject({
      verdict: "confirmed",
      severity: "high",
    });
  });

  it("refuses an unknown or already closed report", () => {
    expect(
      closeReport(deps(), { ...verdict, reportId: "rp_no" }),
    ).toHaveProperty("error");
    const r = openReport(deps(), input());
    if ("error" in r) throw new Error("refused");
    closeReport(deps(), { ...verdict, reportId: r.report.id });
    expect(
      closeReport(deps(), { ...verdict, reportId: r.report.id }),
    ).toHaveProperty("error");
  });

  it("an open report with no investigation closes alone", () => {
    const a = openReport(deps(), input());
    const b = openReport(
      deps({ knownTarget: () => true }),
      input({ target: "reviewer" }),
    );
    if ("error" in a || "error" in b) throw new Error("refused");
    expect(closeReport(deps(), { ...verdict, reportId: a.report.id })).toEqual({
      closed: [a.report.id],
    });
    expect(store.getReport(b.report.id)?.status).toBe("open");
  });
});

describe("parseCloseReport", () => {
  it("reads report_id, verdict, severity and summary", () => {
    expect(
      parseCloseReport({
        report_id: "rp_1",
        verdict: "confirmed",
        severity: "low",
        summary: "ok",
      }),
    ).toEqual({
      action: {
        reportId: "rp_1",
        verdict: "confirmed",
        severity: "low",
        summary: "ok",
      },
    });
    expect(
      parseCloseReport({ report_id: "rp_1", verdict: "maybe", summary: "x" }),
    ).toHaveProperty("error");
    expect(
      parseCloseReport({ report_id: "rp_1", verdict: "one-off" }),
    ).toHaveProperty("error");
  });
});

describe("store reads", () => {
  it("lists newest first, by target, status and reporter, and finds a seen signal", () => {
    const a = openReport(
      deps(),
      input({ signal: "bad:2026-W50", reporter: "system" }),
    );
    now += 1000;
    const b = openReport(
      deps(),
      input({ target: "reviewer", reporter: "external:t" }),
    );
    if ("error" in a || "error" in b) throw new Error("refused");
    expect(store.reports({}).map((r) => r.id)).toEqual([
      b.report.id,
      a.report.id,
    ]);
    expect(store.reports({ target: "reviewer" }).map((r) => r.id)).toEqual([
      b.report.id,
    ]);
    expect(store.reports({ reporter: "system" }).map((r) => r.id)).toEqual([
      a.report.id,
    ]);
    expect(store.reports({ status: "closed" })).toEqual([]);
    expect(store.reports({ limit: 1 })).toHaveLength(1);
    expect(store.signalSeen("bad:2026-W50", "2026-12-12T00:00:00.000Z")).toBe(
      true,
    );
    expect(store.signalSeen("bad:2026-W50", "2026-12-20T00:00:00.000Z")).toBe(
      false,
    );
    expect(store.signalSeen("bad:other", "2026-12-12T00:00:00.000Z")).toBe(
      false,
    );
    expect(
      store
        .reportsSince("builder", "2026-12-12T00:00:00.000Z")
        .map((r) => r.id),
    ).toEqual([a.report.id]);
  });
});

describe("reportView", () => {
  it("shapes a record for the API", () => {
    const r = openReport(deps(), input({ kind: "bug", expected: "stop" }));
    if ("error" in r) throw new Error("refused");
    expect(reportView(store.getReport(r.report.id) as ReportRecord)).toEqual({
      id: r.report.id,
      target: "builder",
      tasks: [],
      kind: "bug",
      what: "it ran the tests after the commit",
      expected: "stop",
      reporter: "human",
      status: "investigating",
      investigation_task: "t_inv1",
      verdict: null,
      created_at: "2026-12-19T10:00:00.000Z",
    });
    closeReport(deps(), {
      reportId: r.report.id,
      verdict: "confirmed",
      severity: "medium",
      summary: "fix it",
    });
    expect(
      reportView(store.getReport(r.report.id) as ReportRecord).verdict,
    ).toEqual({
      verdict: "confirmed",
      severity: "medium",
      summary: "fix it",
      closed_at: "2026-12-19T10:00:00.000Z",
    });
  });
});
