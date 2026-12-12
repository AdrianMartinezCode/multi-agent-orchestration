// A planner sizes a plan to the task from the workflow's step library, the
// plan is stored, approved when the policy says so, run and revised (ADR 0122,
// 0120). The keys and the library are read in src/adaptive/settings.ts; the
// plan tools, checks, CLI and route are the plans feature (ADR 0136).
import { type AdaptiveKindView, planView } from "../adaptive/plan-view.ts";
import { FILE_KEYS, ROOT_KEYS, readAdaptive } from "../core/domain/workflows/adaptive-settings.ts";
import type { WorkflowKindDef } from "./types.ts";

export const adaptive: WorkflowKindDef = {
  // Read on use: a feature module can load this file before settings.ts is done.
  get rootKeys() {
    return ROOT_KEYS;
  },
  get fileKeys() {
    return FILE_KEYS;
  },
  check(wf) {
    readAdaptive(wf);
  },
  routerNote(wf) {
    const st = readAdaptive(wf);
    const approval =
      st.approval === "always"
        ? "Every plan needs your caller's approval before its first step."
        : st.approval === "never"
          ? "Plans need no approval."
          : `Plans larger than ${st.approveAbove} need your caller's approval before their first step.`;
    const plan = st.planner
      ? `Task \`${st.planner}\` with the request (first line \`Workflow: ${wf.name}, step: plan\`, plus your task's \`Workspace:\`). It sizes the task and stores the plan on your task with set_plan; read it with get_plan("${wf.name}").`
      : `Size the task yourself and store the plan with set_plan("${wf.name}", …).`;
    const library = st.library.map((t) => {
      const tags = [
        t.agent ?? "you",
        ...(t.cost ? [`cost ${t.cost}`] : []),
        ...(t.writes ? ["writes"] : []),
        ...(t.checks ? ["checks"] : []),
        ...(t.gate ? ["gate: human"] : []),
      ];
      return `- ${t.name} (${tags.join(", ")}) — when ${t.when.replace(/\.$/, "")}.`;
    });
    const review = st.reviewFrom
      ? ` From size ${st.reviewFrom} on, every writes step needs a checks step after it.`
      : "";
    return [
      "## Step library",
      ...library,
      "",
      "## How to run this adaptive workflow",
      `A plan takes only the library steps this task needs: the smallest plan that covers it, at most ${st.maxSteps} steps, sizes ${st.sizes.join(", ")}.${review}`,
      `1. Plan. ${plan}`,
      `2. Approve. ${approval} Ask with update_task (state input-required), showing the size, rationale and steps; record the answer with update_plan(approval). Never run a step of a plan that waits for approval.`,
      `3. Run. Hand each step to its agent with create_task, first line \`Workflow: ${wf.name}, step: <id>\`, then what its template says; a step with no agent is yours. Steps whose depends_on are all done may run at the same time. Subtasks mark their step running, done or failed; mark skipped or failed steps yourself with update_plan(step, status).`,
      "4. Re-plan with set_plan and a reason when a step fails twice, a check rejects the work twice, or a result changes what later steps need. Steps that are done or running stay.",
      "5. When every step is done or skipped, end your turn with the report.",
    ].join("\n");
  },
  view(wf, ctx): AdaptiveKindView {
    const st = readAdaptive(wf);
    const { library, ...settings } = st;
    return {
      settings,
      library,
      plans: ctx.store.plans
        .byWorkflow(wf.name)
        .map((p) => planView(p, st, ctx.store.tasks)),
    };
  },
  // An open run's chip: the first step that runs now, and how far the plan is.
  runStep(wf, task, store) {
    const plan = store.plans.get(task.id);
    if (!plan) return undefined;
    const v = planView(plan, readAdaptive(wf), store.tasks);
    const step = v.current[0];
    if (step === undefined || v.total === 0) return undefined;
    return {
      step,
      stepIndex: Math.min(v.done + 1, v.total),
      steps: v.total,
    };
  },
};
