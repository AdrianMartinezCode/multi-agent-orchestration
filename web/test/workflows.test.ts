// The pure side of the Workflows view: the rows' words, search, loops and runs per step.
import { describe, expect, it } from "vitest";
import type { WorkflowRow, WorkflowRun, WorkflowStep } from "../src/wire.ts";
import {
  loopsOf,
  ownerLabel,
  runsAtSteps,
  runsLine,
  searchWorkflows,
  stepChip,
  workflowChipText,
  workflowStepsLine,
} from "../src/workflows.ts";

const row = (over: Partial<WorkflowRow> = {}): WorkflowRow => ({
  name: "dev-change",
  owner: "team",
  ownerId: "dev",
  description: "Spec, build, review, fix, finish a code change",
  files: 6,
  subWorkflows: 0,
  attachedBy: ["team:dev"],
  errors: [],
  runs: 7,
  running: 2,
  ...over,
});

const run = (over: Partial<WorkflowRun> = {}): WorkflowRun => ({
  task: "t_1",
  title: "Add a login page",
  state: "working",
  costUsd: 0.5,
  steps: 5,
  thread: "task:t_1",
  createdAt: "2026-12-09T13:02:11.000Z",
  ...over,
});

describe("runsLine", () => {
  it("says running and runs for an attached workflow", () => {
    expect(runsLine(row())).toBe("2 running · 7 runs");
  });

  it("leaves the running count out when nothing runs, and says 1 run in the singular", () => {
    expect(runsLine(row({ running: 0 }))).toBe("7 runs");
    expect(runsLine(row({ running: 0, runs: 1 }))).toBe("1 run");
    expect(runsLine(row({ running: 1, runs: 1 }))).toBe("1 running · 1 run");
  });

  it("says not attached when no team or agent names it", () => {
    expect(runsLine(row({ attachedBy: [], runs: 0, running: 0 }))).toBe(
      "not attached · 0 runs",
    );
  });
});

describe("ownerLabel", () => {
  it("names the owner: shared, team dev, agent builder", () => {
    expect(ownerLabel(row({ owner: "shared" }))).toBe("shared");
    expect(ownerLabel(row())).toBe("team dev");
    expect(ownerLabel(row({ owner: "agent", ownerId: "builder" }))).toBe(
      "agent builder",
    );
  });
});

describe("searchWorkflows", () => {
  const rows = [
    row(),
    row({
      name: "nightly-research",
      owner: "agent",
      ownerId: "researcher",
      description: "Collect and summarise",
      attachedBy: ["agent:researcher"],
    }),
  ];

  it("keeps everything for an empty query", () => {
    expect(searchWorkflows(rows, "  ")).toEqual(rows);
  });

  it("matches the name, description, owner and who attaches it, ignoring case", () => {
    const names = (q: string) => searchWorkflows(rows, q).map((r) => r.name);
    expect(names("NIGHTLY")).toEqual(["nightly-research"]);
    expect(names("summarise")).toEqual(["nightly-research"]);
    expect(names("team:dev")).toEqual(["dev-change"]);
    expect(names("researcher")).toEqual(["nightly-research"]);
    expect(names("nope")).toEqual([]);
  });
});

describe("stepChip", () => {
  it("reads the step and its place: review 3/5", () => {
    expect(stepChip(run({ step: "review", stepIndex: 3 }))).toBe("review 3/5");
  });

  it("is nothing when the run has no step", () => {
    expect(stepChip(run())).toBeNull();
  });
});

describe("workflowChipText", () => {
  const ids = ["spec", "build", "review", "fix", "finish"];

  it("reads 'dev-change · build 2/5' with the workflow's steps known", () => {
    expect(workflowChipText("dev-change", "build", ids)).toBe(
      "dev-change · build 2/5",
    );
    expect(workflowChipText("dev-change", "finish", ids)).toBe(
      "dev-change · finish 5/5",
    );
  });

  it("drops the place while the steps are unknown or do not name the step", () => {
    expect(workflowChipText("dev-change", "build", undefined)).toBe(
      "dev-change · build",
    );
    expect(workflowChipText("dev-change", "ghost", ids)).toBe(
      "dev-change · ghost",
    );
  });

  it("is just the workflow when the run has no step", () => {
    expect(workflowChipText("dev-change", undefined, ids)).toBe("dev-change");
  });
});

describe("workflowStepsLine", () => {
  it("lists the steps that name the agent: 'dev-change: build, fix'", () => {
    expect(
      workflowStepsLine({ name: "dev-change", steps: ["build", "fix"] }),
    ).toBe("dev-change: build, fix");
  });

  it("is the bare name when no step is listed", () => {
    expect(workflowStepsLine({ name: "dev-change", steps: [] })).toBe(
      "dev-change",
    );
  });
});

describe("loopsOf", () => {
  const steps: WorkflowStep[] = [
    { id: "spec", order: 1, title: "Spec", next: ["build"] },
    { id: "build", order: 2, title: "Build", next: ["review"] },
    { id: "review", order: 3, title: "Review", next: ["fix", "finish"] },
    { id: "fix", order: 4, title: "Fix", next: ["review"] },
    { id: "finish", order: 5, title: "Finish", gate: "human" },
  ];

  it("finds a step whose next goes back to an earlier one", () => {
    expect(loopsOf(steps)).toEqual([
      {
        from: "fix",
        to: "review",
        text: "fix goes back to review (next: review)",
      },
    ]);
  });

  it("finds no loop in a straight line, and ignores a next that names no step", () => {
    expect(loopsOf(steps.slice(0, 2))).toEqual([]);
    expect(loopsOf([{ id: "a", title: "A", next: ["ghost"] }])).toEqual([]);
  });
});

describe("runsAtSteps", () => {
  it("counts the open runs at each step", () => {
    const runs = [
      run({ task: "a", step: "review", stepIndex: 3 }),
      run({ task: "b", step: "review", stepIndex: 3 }),
      run({ task: "c", step: "build", stepIndex: 2 }),
      run({ task: "d", state: "completed" }),
    ];
    expect(runsAtSteps(runs)).toEqual({ review: 2, build: 1 });
  });
});
