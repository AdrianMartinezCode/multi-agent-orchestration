// Adaptive workflows (ADR 0120): the kind's keys and library checks, plan
// validation, the approval a version starts in, the plan store and its
// revisions, and the derived step statuses.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadWorkflow } from "../src/adapters/definitions/workflows.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import type { AgentConfigError } from "../src/core/domain/agent-config/errors.ts";
import {
  type AdaptiveSettings,
  readAdaptive,
} from "../src/core/domain/workflows/adaptive-settings.ts";
import { renderRouter } from "../src/core/domain/workflows/router.ts";
import {
  approvalFor,
  checkPlan,
  findCycle,
  type PlanDraft,
  readDraft,
} from "../src/features/plans/app/check.ts";
import { planView, stepStatuses } from "../src/features/plans/app/plan-view.ts";
import type { PlanStep } from "../src/features/plans/ports/store.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "adaptive-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function put(path: string, content: string): void {
  const file = join(root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, content);
}

const ROOT = [
  "kind: adaptive",
  "planner: planner",
  "max_steps: 4",
  "approval: above-size",
  "approve_above: small",
  "review_from: medium",
].join("\n");

function folder(rootKeys = ROOT): string {
  put(
    "x/WORKFLOW.md",
    `---\nname: x\ndescription: d\n${rootKeys}\n---\nHow to use it.\n`,
  );
  put(
    "x/scout.md",
    "---\nname: scout\ndescription: Map the code\nwhen: unfamiliar code\nagent: scout\ncost: low\n---\n",
  );
  put(
    "x/build.md",
    "---\nname: build\ndescription: Build it\nwhen: always\nagent: builder\ncost: high\nwrites: true\n---\n",
  );
  put(
    "x/review.md",
    "---\nname: review\ndescription: Review it\nwhen: medium and up\nagent: reviewer\nchecks: true\n---\n",
  );
  put(
    "x/report.md",
    "---\nname: report\ndescription: The lead reports\nwhen: always\n---\n",
  );
  put("x/templates/input.md", "---\nname: input\ndescription: A form\n---\n");
  return join(root, "x");
}

const settings = (): AdaptiveSettings => readAdaptive(loadWorkflow(folder()));

const fail = (fn: () => unknown): AgentConfigError => {
  try {
    fn();
  } catch (e) {
    return e as AgentConfigError;
  }
  throw new Error("did not throw");
};

const step = (id: string, template: string, deps: string[] = []): PlanStep => ({
  id,
  template,
  title: `Do ${id}`,
  dependsOn: deps,
  acceptance: [],
});

const draft = (
  size: string,
  steps: PlanStep[],
  reason?: string,
): PlanDraft => ({
  size,
  rationale: "Because.",
  risks: [],
  steps,
  ...(reason && { reason }),
});

const agents = new Set(["scout", "builder", "reviewer", "planner"]);
const ctx = (extra = {}) => ({
  settings: settings(),
  agentExists: (id: string) => agents.has(id),
  ...extra,
});

describe("adaptive kind: load", () => {
  it("reads settings, defaults and the step library", () => {
    const st = settings();
    expect(st).toMatchObject({
      planner: "planner",
      maxSteps: 4,
      approval: "above-size",
      approveAbove: "small",
      sizes: ["trivial", "small", "medium", "large"],
      reviewFrom: "medium",
    });
    // Files without when: (templates/input.md) are not steps.
    expect(st.library.map((t) => t.name)).toEqual([
      "build",
      "report",
      "review",
      "scout",
    ]);
    expect(st.library.find((t) => t.name === "build")).toMatchObject({
      agent: "builder",
      cost: "high",
      writes: true,
      checks: false,
    });
    const bare = readAdaptive(loadWorkflow(folder("kind: adaptive")));
    expect(bare).toMatchObject({ maxSteps: 10, approval: "always" });
  });

  it.each([
    ["approval: sometimes", "approval"],
    ["approval: above-size", "approve_above"],
    ["approve_above: small", "approve_above"],
    ["max_steps: 0", "max_steps"],
    ["max_steps: many", "max_steps"],
    ["sizes: [s, s]", "sizes"],
    ["review_from: huge", "review_from"],
    ["planner: Bad Id", "planner"],
  ])("rejects %s naming %s", (line, field) => {
    const e = fail(() => loadWorkflow(folder(`kind: adaptive\n${line}`)));
    expect(e.field).toBe(field);
    expect(e.file).toBe(join(root, "x", "WORKFLOW.md"));
  });

  it("rejects bad template keys, naming the file", () => {
    folder();
    put("x/odd.md", "---\nname: odd\ndescription: d\ncost: low\n---\n");
    const e = fail(() => loadWorkflow(join(root, "x")));
    expect([e.file, e.field]).toEqual([join(root, "x", "odd.md"), "cost"]);
    put(
      "x/odd.md",
      "---\nname: odd\ndescription: d\nwhen: x\ncost: huge\n---\n",
    );
    expect(fail(() => loadWorkflow(join(root, "x"))).field).toBe("cost");
    put(
      "x/odd.md",
      "---\nname: odd\ndescription: d\nwhen: x\nwrites: yes\n---\n",
    );
    expect(fail(() => loadWorkflow(join(root, "x"))).field).toBe("writes");
  });

  it("needs a step library, and keeps its keys out of other kinds", () => {
    put("y/WORKFLOW.md", "---\nname: y\ndescription: d\nkind: adaptive\n---\n");
    put("y/a.md", "---\nname: a\ndescription: d\n---\n");
    expect(fail(() => loadWorkflow(join(root, "y"))).field).toBe("kind");
    put("z/WORKFLOW.md", "---\nname: z\ndescription: d\nmax_steps: 3\n---\n");
    expect(fail(() => loadWorkflow(join(root, "z"))).field).toBe("max_steps");
    put("w/WORKFLOW.md", "---\nname: w\ndescription: d\n---\n");
    put("w/a.md", "---\nname: a\ndescription: d\nwhen: x\n---\n");
    expect(fail(() => loadWorkflow(join(root, "w"))).field).toBe("when");
  });

  it("tells the lead how to run it in the router", () => {
    const router = renderRouter(loadWorkflow(folder()), "x");
    expect(router).toContain("Kind: adaptive.");
    expect(router).toContain("## How to run this adaptive workflow");
    expect(router).toContain("Task `planner`");
    expect(router).toContain("larger than small need your caller's approval");
    expect(router).toContain("`Workflow: x, step: <id>`");
    expect(router).toContain("at most 4 steps");
  });
});

describe("plan validation", () => {
  it("accepts a small plan and a medium plan with its review", () => {
    expect(checkPlan(draft("small", [step("build", "build")]), ctx())).toEqual(
      [],
    );
    const medium = draft("medium", [
      step("scout", "scout"),
      step("build", "build", ["scout"]),
      step("review", "review", ["build"]),
    ]);
    expect(checkPlan(medium, ctx())).toEqual([]);
  });

  it("reports every problem at once", () => {
    const errors = checkPlan(
      draft("huge", [
        step("a", "build", ["b"]),
        step("b", "build", ["a"]),
        step("a", "deploy"),
        { ...step("c", "scout", ["c", "nope"]), agent: "ghost" },
        step("Bad_Id", "report"),
      ]),
      ctx(),
    );
    const text = errors.join("\n");
    expect(text).toContain("size 'huge'");
    expect(text).toContain("5 steps is more than max_steps 4");
    expect(text).toContain("'a' is used twice");
    expect(text).toContain("template 'deploy' is not in the library");
    expect(text).toContain("agent 'ghost' does not exist");
    expect(text).toContain("step c depends on itself");
    expect(text).toContain("depends on 'nope'");
    expect(text).toContain("cycle");
    expect(text).toContain("'Bad_Id'");
  });

  it("finds cycles with Kahn's algorithm", () => {
    expect(findCycle([step("a", "x"), step("b", "x", ["a"])])).toBeUndefined();
    expect(
      findCycle([
        step("a", "x", ["c"]),
        step("b", "x", ["a"]),
        step("c", "x", ["b"]),
        step("d", "x"),
      ]),
    ).toEqual(["a", "b", "c"]);
  });

  it("needs a check after a writing step from review_from on", () => {
    const unchecked = draft("medium", [step("build", "build")]);
    expect(checkPlan(unchecked, ctx()).join()).toContain(
      "step build changes things and nothing checks it",
    );
    // A review that does not depend on the build does not count.
    const parallel = draft("large", [
      step("build", "build"),
      step("review", "review"),
    ]);
    expect(checkPlan(parallel, ctx())).toHaveLength(1);
  });

  it("reads tool arguments and rejects a bad shape", () => {
    const ok = readDraft({
      size: "small",
      rationale: "One file.",
      steps: [{ id: "build", template: "build", title: "B", depends_on: [] }],
    });
    expect(ok).toEqual({
      draft: {
        size: "small",
        rationale: "One file.",
        risks: [],
        steps: [step("build", "build")].map((s) => ({ ...s, title: "B" })),
      },
    });
    const bad = readDraft({
      size: "",
      rationale: "r",
      steps: [{ id: "a", template: "b", title: "t", gate: "robot" }, 3],
    });
    expect(bad).toEqual({
      errors: [
        "'size' must be one of the workflow's sizes",
        "steps[0].gate must be human",
        "steps[1] must be an object",
      ],
    });
  });
});

describe("plan store, revisions and approval", () => {
  let store: SqliteStore;
  beforeEach(() => {
    store = new SqliteStore(join(root, "db.sqlite"));
  });
  afterEach(() => store.close());

  const task = () =>
    store.tasks.create({
      agent: "lead",
      requestedBy: "human",
      input: "Workflow: x\n\nAdd a page",
    });

  it("stores versions with reasons, keeps marks, and starts approval by policy", () => {
    const st = settings();
    const t = task();
    const v1 = draft("medium", [
      step("scout", "scout"),
      step("build", "build", ["scout"]),
      step("review", "review", ["build"]),
    ]);
    expect(approvalFor(v1, st)).toEqual({ approval: "pending" });
    expect(approvalFor(draft("small", v1.steps), st)).toEqual({
      approval: "not-required",
    });
    let plan = store.plans.revise(
      t.id,
      "x",
      { ...v1, by: "planner" },
      approvalFor(v1, st),
    );
    expect(plan).toMatchObject({ version: 1, approval: "pending" });
    plan = store.plans.setApproval(t.id, { approval: "approved", by: "lead" });
    expect(plan).toMatchObject({ approval: "approved", approvedVersion: 1 });
    plan = store.plans.mark(t.id, "scout", "done", "lead", "map ready");
    expect(plan.marks.scout).toMatchObject({
      status: "done",
      note: "map ready",
    });

    // A revision that drops the done step is refused.
    const dropped = draft("medium", v1.steps.slice(1), "Scout not needed");
    const statuses = { scout: "done" as const };
    expect(
      checkPlan(dropped, ctx({ previous: plan, statuses })).join(),
    ).toContain("step scout is done");
    expect(
      checkPlan(draft("medium", v1.steps), ctx({ previous: plan })).join(),
    ).toContain("needs 'reason'");

    // Same agents and size: the approval carries over.
    const v2 = draft(
      "medium",
      [
        ...v1.steps.slice(0, 2),
        step("build-2", "build", ["build"]),
        {
          ...step("review", "review", ["build-2"]),
        },
      ],
      "Split the build in two",
    );
    expect(checkPlan(v2, ctx({ previous: plan, statuses }))).toEqual([]);
    const carried = approvalFor(v2, st, plan);
    expect(carried).toMatchObject({ approval: "approved", version: 2 });
    plan = store.plans.revise(t.id, "x", { ...v2, by: "lead" }, carried);
    expect(plan).toMatchObject({
      version: 2,
      approval: "approved",
      approvedVersion: 2,
    });
    expect(plan.revisions.map((r) => r.reason)).toEqual([
      undefined,
      "Split the build in two",
    ]);
    expect(plan.marks.scout?.status).toBe("done");

    // A larger size waits for approval again.
    const v3 = draft("large", v2.steps, "It is bigger");
    expect(approvalFor(v3, st, plan)).toEqual({ approval: "pending" });
    expect(store.plans.byWorkflow("x").map((p) => p.taskId)).toEqual([t.id]);
    expect(store.plans.get("t_missing")).toBeNull();
  });

  it("derives step status from subtasks, the newer of mark and subtask winning", () => {
    const st = settings();
    const t = task();
    const d = draft("medium", [
      step("scout", "scout"),
      step("build", "build", ["scout"]),
      step("review", "review", ["build"]),
    ]);
    store.plans.revise(
      t.id,
      "x",
      { ...d, by: "lead" },
      { approval: "not-required" },
    );
    const sub = (input: string) =>
      store.tasks.create({
        agent: "scout",
        requestedBy: "lead",
        parentTaskId: t.id,
        input,
      });
    const scout = sub("Workflow: x, step: scout\n\nMap it");
    store.tasks.setState(scout.id, "working");
    // `file:` names a step when one step uses that template.
    const build = sub("Workflow: x, file: build.md\n\nBuild it");
    store.tasks.setState(build.id, "working");
    let view = planView(store.plans.get(t.id) as never, st, store.tasks);
    expect(view.steps.map((s) => [s.id, s.status, s.level])).toEqual([
      ["scout", "running", 0],
      ["build", "running", 1],
      ["review", "pending", 2],
    ]);
    expect(view.current).toEqual(["scout", "build"]);
    store.tasks.setState(scout.id, "completed", { result: "ok" });
    store.tasks.setState(build.id, "failed", { error: "boom" });
    const statuses = stepStatuses(store.plans.get(t.id) as never, store.tasks);
    expect(statuses.get("scout")).toEqual({
      status: "done",
      subtask: scout.id,
    });
    expect(statuses.get("build")?.status).toBe("failed");
    // A later mark wins over the failed subtask.
    store.plans.mark(t.id, "build", "skipped", "lead", "done by hand");
    view = planView(store.plans.get(t.id) as never, st, store.tasks);
    expect(view.steps[1]).toMatchObject({
      status: "skipped",
      note: "done by hand",
    });
    expect(view.current).toEqual(["review"]);
    expect(view).toMatchObject({ done: 2, total: 3, title: "Add a page" });
  });
});
