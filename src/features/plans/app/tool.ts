// The plan tools of adaptive workflows (ADR 0120): `get_plan`, `set_plan` and
// `update_plan`, offered to agents that read an adaptive workflow and gated as
// `plan(Op, Workflow)`. A plan is written at once, not at the turn's commit, so
// the planner hears what is wrong with it in the same turn; storing the same
// version twice (a replayed turn) changes nothing.
import { isDeepStrictEqual } from "node:util";
import {
  type PlanView,
  planView,
  stepStatuses,
} from "../../../core/app/queries/plan-view.ts";
import { taskIdOf } from "../../../core/domain/task.ts";
import type { AgentSpec, ToolSpec } from "../../../core/domain/types.ts";
import {
  type AdaptiveSettings,
  readAdaptive,
} from "../../../core/domain/workflows/adaptive-settings.ts";
import type { Definitions } from "../../../ports/definitions.ts";
import type { Repositories } from "../../../ports/store/store.ts";
import type { FeatureAction, FeatureTool } from "../../types.ts";
import {
  type PlanRepos,
  STEP_STATUSES,
  type StepStatus,
  type StoredPlan,
} from "../ports/store.ts";
import { approvalFor, checkPlan, readDraft } from "./check.ts";

/** A read, set or update of the plan of an adaptive workflow run. */
export type PlanAction = {
  kind: "plan";
  op: "get" | "set" | "update";
  workflow: string;
  /** The run's task; the tool picks one when absent. */
  taskId?: string;
  args: Record<string, unknown>;
};

const asFeature = (action: PlanAction) => action as unknown as FeatureAction;
const asPlan = (action: FeatureAction) => action as unknown as PlanAction;

const OPS = {
  get_plan: "get",
  set_plan: "set",
  update_plan: "update",
} as const;

const WORKFLOW = {
  type: "string",
  description: "The adaptive workflow's name",
};
const TASK_ID = {
  type: "string",
  description:
    "The run's task: your own task by default, or your caller's when you are the workflow's planner",
};

const PLAN_TOOL_SPECS: ToolSpec[] = [
  {
    name: "get_plan",
    description:
      "Read the plan of an adaptive workflow run: size, steps with status and dependencies, approval and revisions.",
    parameters: {
      type: "object",
      properties: { workflow: WORKFLOW, task_id: TASK_ID },
      required: ["workflow"],
    },
  },
  {
    name: "set_plan",
    description:
      "Store the plan of an adaptive workflow run, or a new version of it. Steps come from the workflow's step library; the plan is checked (templates, agents, dependencies without cycles, max_steps) and every problem is returned at once. A revision needs 'reason' and keeps the steps that are done or running.",
    parameters: {
      type: "object",
      properties: {
        workflow: WORKFLOW,
        task_id: TASK_ID,
        size: {
          type: "string",
          description: "The size class, one of the workflow's sizes",
        },
        rationale: {
          type: "string",
          description: "Why this size and these steps, in a few lines",
        },
        risks: { type: "array", items: { type: "string" } },
        steps: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Short id: scout, build-api" },
              template: {
                type: "string",
                description: "A step template of the library",
              },
              title: { type: "string" },
              agent: {
                type: "string",
                description: "Leave out for the template's agent",
              },
              depends_on: { type: "array", items: { type: "string" } },
              gate: { type: "string", enum: ["human"] },
              acceptance: {
                type: "array",
                items: { type: "string" },
                description: "How to tell the step is done",
              },
            },
            required: ["id", "template", "title"],
          },
        },
        reason: {
          type: "string",
          description: "Only for a revision: why the plan changes",
        },
      },
      required: ["workflow", "size", "rationale", "steps"],
    },
  },
  {
    name: "update_plan",
    description:
      "Record a step's status (step and status) or the plan's approval (approval) on an adaptive workflow run. Subtasks whose first line says `step: <id>` already set running, done and failed.",
    parameters: {
      type: "object",
      properties: {
        workflow: WORKFLOW,
        task_id: TASK_ID,
        step: { type: "string", description: "A step id of the plan" },
        status: { type: "string", enum: [...STEP_STATUSES] },
        approval: {
          type: "string",
          enum: ["approved", "rejected"],
          description: "Your caller's answer on the plan, as given",
        },
        note: { type: "string" },
      },
      required: ["workflow"],
    },
  },
];

const nonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

/** A plan tool call as an action, or what is wrong with it. */
function toPlanAction(
  name: string,
  args: Record<string, unknown>,
): { action: FeatureAction } | { error: string } {
  const op = OPS[name as keyof typeof OPS];
  const { workflow, task_id: taskId, ...rest } = args;
  if (!nonEmpty(workflow)) {
    return { error: `${name} needs a non-empty string 'workflow'` };
  }
  if (taskId !== undefined && !nonEmpty(taskId)) {
    return { error: `${name}'s 'task_id' must be a non-empty string` };
  }
  return {
    action: asFeature({
      kind: "plan",
      op,
      workflow: workflow.trim(),
      ...(nonEmpty(taskId) && { taskId: taskId.trim() }),
      args: rest,
    }),
  };
}

/**
 * The plan tools, offered to agents that read an adaptive workflow. Any agent's
 * call is still parsed, so the gate denies it (`adaptive_workflow/2`).
 */
export const PLAN_TOOLS: FeatureTool[] = PLAN_TOOL_SPECS.map(
  ({ name, description, parameters }) => ({
    name,
    kind: "plan",
    description,
    inputSchema: parameters as Record<string, unknown>,
    offered: (spec: AgentSpec) =>
      spec.workflows?.some((w) => w.kind === "adaptive") === true,
    toAction: (call) => toPlanAction(call.name, call.args),
    term: (action) => {
      const a = asPlan(action);
      return ["plan", a.op, a.workflow];
    },
    execute: (action, ctx) =>
      runPlanTool(asPlan(action), {
        store: ctx.approvals.store,
        definitions: ctx.definitions,
        spec: ctx.spec,
        thread: ctx.trigger.thread,
      }),
  }),
);

export type PlanToolContext = {
  store: Pick<Repositories, "tasks"> & PlanRepos;
  /** Loads the workflow and tells whether a step's agent exists. */
  definitions: Pick<Definitions, "workflow" | "hasAgent">;
  spec: AgentSpec;
  /** The thread the call comes from: a task's thread. */
  thread: string;
};

function compact(v: PlanView): string {
  const lines = [
    `Plan v${v.version} for task ${v.task} (${v.workflow}): size ${v.size}, approval ${v.approval}${v.approvedVersion ? ` (v${v.approvedVersion})` : ""}, ${v.done}/${v.total} done.`,
    `Rationale: ${v.rationale}`,
    ...v.steps.map(
      (s) =>
        `- ${s.id} [${s.status}] ${s.template}${s.agent ? ` → ${s.agent}` : " → you"}: ${s.title}${s.dependsOn.length ? ` (after ${s.dependsOn.join(", ")})` : ""}${s.gate ? " (gate: human)" : ""}`,
    ),
    v.current.length > 0
      ? `Now: ${v.current.join(", ")}.`
      : v.approval === "pending" || v.approval === "rejected"
        ? `Now: nothing; the plan is ${v.approval === "pending" ? "waiting for approval" : "rejected"}.`
        : "Now: nothing is ready.",
  ];
  return lines.join("\n");
}

/** Runs an allowed plan tool call; the answer is text for the model. */
export function runPlanTool(action: PlanAction, ctx: PlanToolContext): string {
  try {
    return run(action, ctx);
  } catch (err) {
    return `error: ${(err as Error).message}`;
  }
}

function run(action: PlanAction, ctx: PlanToolContext): string {
  const { spec, store, definitions } = ctx;
  const def = spec.workflows?.find((w) => w.name === action.workflow);
  if (!def) return `error: no workflow '${action.workflow}'`;
  const wf = definitions.workflow(def.dir);
  if (wf.kind !== "adaptive") {
    return `error: workflow ${wf.name} is ${wf.kind}, not adaptive`;
  }
  const st = readAdaptive(wf);
  const target = runTask(action, ctx, st);
  if ("error" in target) return `error: ${target.error}`;
  const taskId = target.id;
  const plan = store.plans.get(taskId);
  if (plan && plan.workflow !== wf.name) {
    return `error: task ${taskId} has a plan of workflow ${plan.workflow}`;
  }
  const show = (p: StoredPlan) => compact(planView(p, st, store.tasks));
  if (action.op === "get") {
    return plan ? show(plan) : `no plan yet for task ${taskId}`;
  }
  if (action.op === "set") {
    const read = readDraft(action.args);
    if ("errors" in read) return notStored(read.errors);
    const { draft } = read;
    const last = plan?.revisions.at(-1);
    if (
      last &&
      isDeepStrictEqual(
        {
          size: last.size,
          rationale: last.rationale,
          risks: last.risks,
          steps: last.steps,
        },
        {
          size: draft.size,
          rationale: draft.rationale,
          risks: draft.risks,
          steps: draft.steps,
        },
      )
    ) {
      return `unchanged: this is already v${last.version}\n${show(plan as StoredPlan)}`;
    }
    const statuses: Record<string, StepStatus> = {};
    if (plan) {
      for (const [id, s] of stepStatuses(plan, store.tasks)) {
        statuses[id] = s.status;
      }
    }
    const errors = checkPlan(draft, {
      settings: st,
      agentExists: (id) => definitions.hasAgent(id),
      ...(plan && { previous: plan }),
      statuses,
    });
    if (errors.length > 0) return notStored(errors);
    const approval = approvalFor(draft, st, plan ?? undefined);
    const stored = store.plans.revise(
      taskId,
      wf.name,
      { ...draft, by: spec.id },
      approval,
    );
    store.tasks.append(taskId, "plan.updated", {
      version: stored.version,
      approval: stored.approval,
      by: spec.id,
    });
    const next =
      stored.approval === "pending"
        ? "\nThe plan needs approval: show it to your caller and record the answer with update_plan(approval)."
        : "";
    return `stored v${stored.version}\n${show(stored)}${next}`;
  }
  if (!plan) return `error: no plan yet for task ${taskId}; use set_plan`;
  return update(action, ctx, plan, show);
}

function update(
  action: PlanAction,
  ctx: PlanToolContext,
  plan: StoredPlan,
  show: (p: StoredPlan) => string,
): string {
  const { step, status, approval, note } = action.args;
  if (note !== undefined && !nonEmpty(note)) {
    return "error: 'note' must be a non-empty string";
  }
  const by = ctx.spec.id;
  let stored: StoredPlan;
  if (approval !== undefined) {
    if (step !== undefined || status !== undefined) {
      return "error: give either 'approval', or 'step' and 'status'";
    }
    if (approval !== "approved" && approval !== "rejected") {
      return "error: 'approval' must be approved or rejected";
    }
    if (plan.approval === "not-required") {
      return `error: plan v${plan.version} needs no approval`;
    }
    stored = ctx.store.plans.setApproval(plan.taskId, {
      approval,
      by,
      ...(nonEmpty(note) && { note }),
      version: plan.version,
    });
  } else {
    const steps = plan.revisions.at(-1)?.steps ?? [];
    if (!nonEmpty(step) || !steps.some((s) => s.id === step)) {
      return `error: 'step' must be one of ${steps.map((s) => s.id).join(", ")}`;
    }
    if (!STEP_STATUSES.includes(status as StepStatus)) {
      return `error: 'status' must be one of ${STEP_STATUSES.join(", ")}`;
    }
    stored = ctx.store.plans.mark(
      plan.taskId,
      step,
      status as StepStatus,
      by,
      nonEmpty(note) ? note : undefined,
    );
  }
  ctx.store.tasks.append(plan.taskId, "plan.updated", {
    version: stored.version,
    approval: stored.approval,
    by,
    ...(nonEmpty(step) && { step, status }),
  });
  return show(stored);
}

function notStored(errors: string[]): string {
  return `error: the plan was not stored:\n${errors.map((e) => `- ${e}`).join("\n")}`;
}

/**
 * The run a plan belongs to: `task_id` when it is the caller's task or above
 * it; by default the caller's own task, or its parent when the caller is the
 * workflow's planner (the lead handed it the planning).
 */
function runTask(
  action: PlanAction,
  ctx: PlanToolContext,
  st: AdaptiveSettings,
): { id: string } | { error: string } {
  const own = taskIdOf(ctx.thread);
  if (!own) return { error: "the plan tools work only from a task's thread" };
  const chain = ctx.store.tasks.chain(own);
  if (action.taskId !== undefined) {
    return chain.some((t) => t.id === action.taskId)
      ? { id: action.taskId }
      : {
          error: `task ${action.taskId} is neither your task nor above it`,
        };
  }
  const parent = chain[1];
  if (ctx.spec.id === st.planner && parent) return { id: parent.id };
  return { id: own };
}
