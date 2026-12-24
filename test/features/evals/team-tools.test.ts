// The evals team's tools (ADR 0162 §6, E4): offered only with `runs_evals`,
// the terms the gate rules will match on, and the run starter `run_eval` uses.
import { describe, expect, it } from "vitest";
// First: the adapters import core modules that import the feature list, so the
// feature module must be the first to load or its tools are read as undefined.
import "../../../src/features/evals/index.ts";
import type { ChainContext } from "../../../src/core/app/chain/types.ts";
import type { AgentSpec } from "../../../src/core/domain/types.ts";
import {
  CANCEL_EVAL_RUN,
  liveRuns,
  RUN_EVAL,
  setRunStarter,
} from "../../../src/features/evals/adapters/run-tool.ts";
import { EVALS_TEAM_TOOLS } from "../../../src/features/evals/adapters/team-tools.ts";
import {
  evalsFacts,
  RUNS_EVALS,
  runsEvals,
} from "../../../src/features/evals/app/field.ts";
import { evals } from "../../../src/features/evals/index.ts";
import type {
  FeatureAction,
  FeatureTool,
} from "../../../src/features/types.ts";

const base = { id: "eval-lead" } as AgentSpec;
const as = (role: string) =>
  ({ ...base, runsEvals: role }) as unknown as AgentSpec;
const tools = [...EVALS_TEAM_TOOLS, RUN_EVAL, CANCEL_EVAL_RUN];
const tool = (name: string): FeatureTool => {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};
const actionOf = (
  name: string,
  args: Record<string, unknown>,
): FeatureAction => {
  const made = tool(name).toAction({ id: "c", name, args });
  if ("error" in made) throw new Error(made.error);
  return made.action;
};
const termOf = (name: string, args: Record<string, unknown>) =>
  tool(name).term(actionOf(name, args), {} as never);

describe("the field", () => {
  it("is a string key read into a role, and a fact with the role", () => {
    expect(RUNS_EVALS).toMatchObject({
      key: "runs_evals",
      specKey: "runsEvals",
    });
    expect(runsEvals(as("designer"))).toBe("designer");
    expect(runsEvals(as("boss"))).toBeNull();
    expect(runsEvals(base)).toBeNull();
    expect(evalsFacts(as("lead"))).toEqual([
      { name: "runs_evals", args: ["eval-lead", "lead"] },
    ]);
    expect(evalsFacts(base)).toEqual([]);
  });

  it("is a fact name and a frontmatter key of the feature", () => {
    expect(evals.factNames).toEqual([
      "judges_evals",
      "runs_evals",
      "labels_evals",
    ]);
    expect(evals.frontmatter?.map((f) => f.key)).toContain("runs_evals");
  });
});

describe("offered", () => {
  it.each(["lead", "designer", "auditor"])(
    "every tool is offered to role %s",
    (role) => {
      for (const t of tools) expect(t.offered?.(as(role))).toBe(true);
    },
  );

  it("is offered to no agent without runs_evals, nor with a role that is not one", () => {
    for (const t of tools) {
      expect(t.offered?.(base)).toBe(false);
      expect(t.offered?.(as("boss"))).toBe(false);
    }
  });

  it("lists the tools of the spec by name, and the feature registers them", () => {
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "cancel_eval_run",
        "close_report",
        "conclude_run",
        "get_calibration",
        "get_eval_run",
        "get_scorecard",
        "get_self_measures",
        "get_task_trace",
        "list_eval_runs",
        "list_findings",
        "list_label_queue",
        "list_reports",
        "propose_change",
        "record_finding",
        "run_eval",
        "sample_tasks",
      ].sort(),
    );
    const registered = new Set((evals.tools ?? []).map((t) => t.name));
    for (const t of tools) expect(registered.has(t.name)).toBe(true);
  });
});

describe("terms", () => {
  it("matches the Design table", () => {
    expect(
      termOf("record_finding", {
        task_id: "t_1",
        target: "builder",
        label: "l",
      }),
    ).toEqual(["record_finding", "builder"]);
    expect(termOf("list_findings", {})).toEqual(["eval_read", "findings"]);
    expect(termOf("get_scorecard", {})).toEqual(["eval_read", "scorecard"]);
    expect(termOf("list_eval_runs", {})).toEqual(["eval_read", "runs"]);
    expect(termOf("get_eval_run", { run_id: "e_1" })).toEqual([
      "eval_read",
      "run",
    ]);
    expect(termOf("get_task_trace", { task_id: "t_1" })).toEqual([
      "eval_read",
      "task",
    ]);
    expect(termOf("sample_tasks", { target: "builder" })).toEqual([
      "eval_read",
      "sample",
    ]);
    expect(termOf("list_label_queue", {})).toEqual(["eval_read", "queue"]);
    expect(termOf("list_reports", { status: "open" })).toEqual([
      "eval_read",
      "reports",
    ]);
    expect(
      termOf("close_report", {
        report_id: "rp_1",
        verdict: "one-off",
        summary: "s",
      }),
    ).toEqual(["close_report", "rp_1"]);
    expect(termOf("get_calibration", {})).toEqual(["eval_read", "calibration"]);
    expect(termOf("get_self_measures", {})).toEqual(["eval_read", "self"]);
    expect(termOf("run_eval", { target: "builder" })).toEqual([
      "run_eval",
      "builder",
      "regression",
    ]);
    expect(
      termOf("run_eval", { target: "builder", suite: "capability" }),
    ).toEqual(["run_eval", "builder", "capability"]);
    expect(termOf("conclude_run", { run_id: "e_1", conclusions: "c" })).toEqual(
      ["conclude_run", "e_1"],
    );
    expect(termOf("cancel_eval_run", { run_id: "e_1" })).toEqual([
      "cancel_eval_run",
      "e_1",
    ]);
  });

  it("carries the leads and the hash of a prepared propose_change", () => {
    const action = {
      ...(actionOf("propose_change", {
        proposals: [
          {
            target: "builder",
            change: "x",
            findings: ["f"],
            evidence_runs: ["e"],
          },
        ],
      }) as object),
      leads: ["lead", "ops"],
      hash: "0123456789abcdef",
    } as unknown as FeatureAction;
    expect(tool("propose_change").term(action, {} as never)).toEqual([
      "propose_change",
      '["lead","ops"]',
      "0123456789abcdef",
    ]);
  });

  it("refuses a call with missing or bad arguments", () => {
    for (const [name, args] of [
      ["record_finding", { target: "builder" }],
      ["get_eval_run", {}],
      ["run_eval", {}],
      ["cancel_eval_run", {}],
      ["cancel_eval_run", { run_id: " " }],
      ["run_eval", { target: "builder", suite: "everything" }],
      ["run_eval", { target: "builder", trials: 0 }],
      ["conclude_run", { run_id: "e_1" }],
      ["propose_change", { proposals: [] }],
    ] as const) {
      expect("error" in tool(name).toAction({ id: "c", name, args })).toBe(
        true,
      );
    }
  });
});

describe("run_eval", () => {
  const ctx = {
    spec: { id: "eval-lead" },
    trigger: { thread: "task:t_9" },
  } as unknown as ChainContext;
  const run = (args: Record<string, unknown>) =>
    RUN_EVAL.execute(
      actionOf("run_eval", args),
      ctx,
      { decision: "allow", rule: "r" } as never,
      {} as never,
    );

  it("without a starter, answers with an error text", () => {
    setRunStarter(null);
    expect(run({ target: "builder" })).toMatch(/^error:/);
  });

  it("with a starter, starts the run as the caller and answers with the run id at once", () => {
    const seen: unknown[] = [];
    setRunStarter((target, opts) => {
      seen.push([target, opts]);
      return { runId: "e_77" };
    });
    expect(
      run({ target: "builder", suite: "capability", trials: 2 }),
    ).toContain("e_77");
    expect(seen).toEqual([
      [
        "builder",
        {
          suite: "capability",
          trials: 2,
          createdBy: "eval-lead",
          replyThread: "task:t_9",
        },
      ],
    ]);
    setRunStarter(null);
  });

  it("tells the caller the run's end comes as a message, so it need not poll", () => {
    setRunStarter(() => ({ runId: "e_79" }));
    expect(run({ target: "builder" })).toMatch(/arrives as a message/);
    setRunStarter(null);
  });

  it("passes a ref on to the starter, and the gate's term stays the same", () => {
    const seen: unknown[] = [];
    setRunStarter((target, opts) => {
      seen.push([target, opts]);
      return { runId: "e_78" };
    });
    run({ target: "builder", ref: "agent/designer" });
    expect(seen).toEqual([
      [
        "builder",
        {
          ref: "agent/designer",
          createdBy: "eval-lead",
          replyThread: "task:t_9",
        },
      ],
    ]);
    expect(
      termOf("run_eval", { target: "builder", ref: "agent/designer" }),
    ).toEqual(["run_eval", "builder", "regression"]);
    setRunStarter(null);
  });

  it("refuses a ref that is not a non-empty string", () => {
    for (const ref of ["", "  ", 5, {}]) {
      const made = RUN_EVAL.toAction({
        id: "c",
        name: "run_eval",
        args: { target: "builder", ref },
      });
      expect("error" in made && made.error).toMatch(/'ref'/);
    }
  });

  it("passes on why a run did not start", () => {
    setRunStarter(() => ({ error: "no regression cases for builder" }));
    expect(run({ target: "builder" })).toBe(
      "error: no regression cases for builder",
    );
    setRunStarter(null);
  });
});

describe("propose_change with case changes alone (ADR 0168 §4)", () => {
  const propose = tool("propose_change");
  const caseOnly = { case_changes: { branch: "designer", files: ["a.md"] } };

  it("takes a call with case_changes and no proposals, and none at all is refused", () => {
    expect(
      "error" in
        propose.toAction({ id: "c", name: "propose_change", args: caseOnly }),
    ).toBe(false);
    expect(
      "error" in
        propose.toAction({ id: "c", name: "propose_change", args: {} }),
    ).toBe(true);
  });

  it("does not require proposals in its schema", () => {
    expect(propose.inputSchema.required).toBeUndefined();
  });

  it("carries no leads and the hash in the gate's term", () => {
    const made = propose.prepare?.(actionOf("propose_change", caseOnly), {
      definitions: {
        teams: () => ({ teams: [] }),
        spec: () => null,
      },
      approvals: { store: { evals: { getRun: () => null } } },
    } as unknown as ChainContext);
    if (!made || "error" in made) throw new Error("not prepared");
    const [name, leads, hash] = propose.term(made.action, {} as never);
    expect([name, leads]).toEqual(["propose_change", "[]"]);
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("answers an approved case-only batch with the approval and no task", () => {
    const taskOps: unknown[] = [];
    const ctx = {
      spec: { id: "eval-lead" },
      trigger: { thread: "task:t_9", id: "m_1" },
      // No proposal is recorded, so the store is never touched.
      approvals: { store: { evals: {} } },
      ids: { uuid: () => "u_1", taskId: () => "t_1" },
      clock: { now: () => 0 },
      taskOps,
    } as unknown as ChainContext;
    const action = {
      ...(actionOf("propose_change", caseOnly) as object),
      leads: [],
      hash: "0123456789abcdef",
    } as unknown as FeatureAction;
    const out = propose.execute(
      action,
      ctx,
      { decision: "allow", rule: "r" } as never,
      {} as never,
    );
    expect(out).toContain("approved and recorded 0 proposal(s)");
    expect(out).toContain("case changes of branch designer (1 file(s))");
    expect(out).toContain("no task was made");
    expect(taskOps).toEqual([]);
  });
});

describe("cancel_eval_run (ADR 0168 §3)", () => {
  const runs = new Map<string, { createdBy: string; status: string }>();
  const ctxOf = (id: string) =>
    ({
      spec: { id },
      approvals: {
        store: { evals: { getRun: (r: string) => runs.get(r) ?? null } },
      },
    }) as unknown as ChainContext;
  const cancel = (id: string, runId: string) =>
    CANCEL_EVAL_RUN.execute(
      actionOf("cancel_eval_run", { run_id: runId }),
      ctxOf(id),
      { decision: "allow", rule: "r" } as never,
      {} as never,
    );

  it("stops a run its caller started and says the end comes as a message", () => {
    runs.set("e_1", { createdBy: "eval-lead", status: "running" });
    let stopped = 0;
    liveRuns.set("e_1", () => void stopped++);
    expect(cancel("eval-lead", "e_1")).toMatch(/^canceling run e_1/);
    expect(stopped).toBe(1);
    liveRuns.delete("e_1");
  });

  it("refuses a run another agent started, and does not stop it", () => {
    runs.set("e_2", { createdBy: "someone-else", status: "running" });
    let stopped = 0;
    liveRuns.set("e_2", () => void stopped++);
    expect(cancel("eval-lead", "e_2")).toMatch(/^error: .*not started by you/);
    expect(stopped).toBe(0);
    liveRuns.delete("e_2");
  });

  it("refuses a run that is over, one this server does not run, and one that does not exist", () => {
    runs.set("e_3", { createdBy: "eval-lead", status: "completed" });
    expect(cancel("eval-lead", "e_3")).toBe(
      "error: run e_3 is already completed",
    );
    runs.set("e_4", { createdBy: "eval-lead", status: "running" });
    expect(cancel("eval-lead", "e_4")).toMatch(/^error: .*not running on this/);
    expect(cancel("eval-lead", "e_none")).toBe("error: no run e_none");
  });
});
