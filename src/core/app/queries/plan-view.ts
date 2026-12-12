// A stored plan as the page and the tools show it (ADR 0120): each step's
// status, from its explicit mark or from the subtask handed out for it
// (whichever is newer), its dependency level, the steps running or next, and
// what each revision added or dropped.

import { isFinal } from "../../../adapters/sqlite/tasks.ts";
import type {
  PlanApproval,
  PlanStep,
  StepStatus,
  StoredPlan,
} from "../../../ports/store/plan.ts";
import type { Task, TaskStore } from "../../../ports/store/task.ts";
import type { AdaptiveSettings } from "../../domain/workflows/adaptive-settings.ts";
import { workflowRequest } from "../../domain/workflows/title.ts";

/** The agent a step goes to: its own, else its template's; undefined means the lead does it. */
export function stepAgent(
  step: PlanStep,
  st: AdaptiveSettings,
): string | undefined {
  return step.agent ?? st.library.find((t) => t.name === step.template)?.agent;
}

/** `kindView` of an adaptive workflow in `GET /api/workflows/:name`. */
export type AdaptiveKindView = {
  settings: Omit<AdaptiveSettings, "library">;
  library: AdaptiveSettings["library"];
  /** Runs with a plan, newest first. */
  plans: PlanView[];
};

export type PlanStepView = PlanStep & {
  status: StepStatus;
  note?: string;
  /** The newest subtask handed out for the step. */
  subtask?: string;
  /** 0 for steps with no dependencies, else one more than the deepest dependency. */
  level: number;
};

export type PlanRevisionView = {
  version: number;
  size: string;
  reason?: string;
  by: string;
  createdAt: string;
  steps: number;
  /** Step ids new in this version, and those it dropped. */
  added: string[];
  removed: string[];
};

export type PlanView = {
  task: string;
  workflow: string;
  title: string;
  state?: Task["state"];
  version: number;
  size: string;
  rationale: string;
  risks: string[];
  approval: PlanApproval;
  approvedVersion?: number;
  approvalBy?: string;
  approvalNote?: string;
  steps: PlanStepView[];
  /** Running steps, else (once the plan may run) the pending steps whose dependencies are all done. */
  current: string[];
  done: number;
  total: number;
  revisions: PlanRevisionView[];
  updatedAt: string;
};

const HEAD_STEP = /\bstep:\s*([a-z0-9-]+)/;
const HEAD_FILE = /\bfile:\s*([^\s,;]+?)(?:\.md)?(?=[\s,;]|$)/;

function fromTask(t: Task): StepStatus {
  if (!isFinal(t.state)) return "running";
  return t.state === "completed" ? "done" : "failed";
}

/** The step a subtask's first line names: `step: <id>`, or `file: <template>.md` when one step uses it. */
function stepOfInput(input: string, steps: PlanStep[]): string | undefined {
  const head = input.split("\n")[0] ?? "";
  const byId = HEAD_STEP.exec(head)?.[1];
  if (byId && steps.some((s) => s.id === byId)) return byId;
  const file = HEAD_FILE.exec(head)?.[1];
  if (!file) return undefined;
  const named = steps.filter((s) => s.template === file);
  return named.length === 1 ? named[0]?.id : undefined;
}

function levels(steps: PlanStep[]): Map<string, number> {
  const out = new Map<string, number>();
  const visit = (s: PlanStep, depth: number): number => {
    const known = out.get(s.id);
    if (known !== undefined) return known;
    if (depth > steps.length) return 0;
    const deps = s.dependsOn
      .map((d) => steps.find((x) => x.id === d))
      .filter((x): x is PlanStep => x !== undefined);
    const level =
      deps.length === 0
        ? 0
        : 1 + Math.max(...deps.map((d) => visit(d, depth + 1)));
    out.set(s.id, level);
    return level;
  };
  for (const s of steps) visit(s, 0);
  return out;
}

/** Each step's status and note: the newer of its mark and its newest subtask. */
export function stepStatuses(
  plan: StoredPlan,
  tasks: Pick<TaskStore, "children">,
): Map<string, { status: StepStatus; note?: string; subtask?: string }> {
  const steps = plan.revisions.at(-1)?.steps ?? [];
  const newest = new Map<string, Task>();
  for (const t of tasks.children(plan.taskId)) {
    const id = stepOfInput(t.input, steps);
    if (id !== undefined) newest.set(id, t);
  }
  const out = new Map<
    string,
    { status: StepStatus; note?: string; subtask?: string }
  >();
  for (const s of steps) {
    const mark = plan.marks[s.id];
    const sub = newest.get(s.id);
    const useMark = mark && (!sub || mark.at >= sub.updatedAt);
    out.set(s.id, {
      status: useMark ? mark.status : sub ? fromTask(sub) : "pending",
      ...(useMark && mark.note !== undefined && { note: mark.note }),
      ...(sub && { subtask: sub.id }),
    });
  }
  return out;
}

export function planView(
  plan: StoredPlan,
  st: AdaptiveSettings | undefined,
  tasks: Pick<TaskStore, "children" | "get">,
): PlanView {
  const last = plan.revisions.at(-1);
  const steps = last?.steps ?? [];
  const statuses = stepStatuses(plan, tasks);
  const level = levels(steps);
  const views: PlanStepView[] = steps.map((s) => {
    const agent = st ? stepAgent(s, st) : s.agent;
    return {
      ...s,
      ...(agent !== undefined && { agent }),
      ...(statuses.get(s.id) ?? { status: "pending" as const }),
      level: level.get(s.id) ?? 0,
    };
  });
  const statusOf = (id: string) => views.find((v) => v.id === id)?.status;
  const running = views.filter((v) => v.status === "running").map((v) => v.id);
  const ready = views
    .filter(
      (v) =>
        v.status === "pending" &&
        v.dependsOn.every((d) =>
          ["done", "skipped"].includes(statusOf(d) ?? ""),
        ),
    )
    .map((v) => v.id);
  const task = tasks.get(plan.taskId);
  return {
    task: plan.taskId,
    workflow: plan.workflow,
    title: task ? workflowRequest(task.input) : plan.taskId,
    ...(task && { state: task.state }),
    version: plan.version,
    size: last?.size ?? "",
    rationale: last?.rationale ?? "",
    risks: last?.risks ?? [],
    approval: plan.approval,
    ...(plan.approvedVersion !== undefined && {
      approvedVersion: plan.approvedVersion,
    }),
    ...(plan.approvalBy !== undefined && { approvalBy: plan.approvalBy }),
    ...(plan.approvalNote !== undefined && {
      approvalNote: plan.approvalNote,
    }),
    steps: views,
    // No step may start while the plan waits for approval or was rejected;
    // a step already running goes on.
    current:
      running.length > 0 ||
      plan.approval === "pending" ||
      plan.approval === "rejected"
        ? running
        : ready,
    done: views.filter((v) => v.status === "done" || v.status === "skipped")
      .length,
    total: views.length,
    revisions: plan.revisions.map((r, i) => {
      const before = new Set(plan.revisions[i - 1]?.steps.map((s) => s.id));
      const now = new Set(r.steps.map((s) => s.id));
      return {
        version: r.version,
        size: r.size,
        ...(r.reason !== undefined && { reason: r.reason }),
        by: r.by,
        createdAt: r.createdAt,
        steps: r.steps.length,
        added: i === 0 ? [] : [...now].filter((id) => !before.has(id)),
        removed: [...before].filter((id) => !now.has(id)),
      };
    }),
    updatedAt: plan.updatedAt,
  };
}
