// A plan for one run of an adaptive workflow (ADR 0120): read from the tool's
// arguments, checked against the workflow's library and limits before it is
// stored, and the approval state a new version starts in. Every problem is
// reported at once, so the planner can fix them all in one more call.
import type {
  ApprovalChange,
  PlanStep,
  StepStatus,
  StoredPlan,
} from "../store/plans.ts";
import { type AdaptiveSettings, needsApproval } from "./settings.ts";

const STEP_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_TEXT = 2000;

export type PlanDraft = {
  size: string;
  rationale: string;
  risks: string[];
  steps: PlanStep[];
  reason?: string;
};

const isText = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

const textList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every(isText);

/** The draft in `args` (`size`, `rationale`, `risks?`, `steps`, `reason?`), or what is wrong with its shape. */
export function readDraft(
  args: Record<string, unknown>,
): { draft: PlanDraft } | { errors: string[] } {
  const errors: string[] = [];
  const { size, rationale, risks, steps, reason } = args;
  if (!isText(size)) errors.push("'size' must be one of the workflow's sizes");
  if (!isText(rationale) || rationale.length > MAX_TEXT) {
    errors.push(
      `'rationale' must be a non-empty string of at most ${MAX_TEXT} characters: why this size and these steps`,
    );
  }
  if (risks !== undefined && !textList(risks)) {
    errors.push("'risks' must be a list of strings");
  }
  if (reason !== undefined && !isText(reason)) {
    errors.push("'reason' must be a non-empty string");
  }
  if (!Array.isArray(steps) || steps.length === 0) {
    errors.push("'steps' must be a non-empty list");
    return { errors };
  }
  const out: PlanStep[] = [];
  steps.forEach((raw, i) => {
    const at = `steps[${i}]`;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      errors.push(`${at} must be an object`);
      return;
    }
    const s = raw as Record<string, unknown>;
    const { id, template, title, agent, depends_on, gate, acceptance } = s;
    if (!isText(id)) errors.push(`${at}.id must be a non-empty string`);
    if (!isText(template))
      errors.push(`${at}.template must name a step template`);
    if (!isText(title)) errors.push(`${at}.title must be a non-empty string`);
    if (agent !== undefined && !isText(agent)) {
      errors.push(`${at}.agent must be an agent id`);
    }
    if (depends_on !== undefined && !textList(depends_on)) {
      errors.push(`${at}.depends_on must be a list of step ids`);
    }
    if (gate !== undefined && gate !== "human") {
      errors.push(`${at}.gate must be human`);
    }
    if (acceptance !== undefined && !textList(acceptance)) {
      errors.push(`${at}.acceptance must be a list of strings`);
    }
    out.push({
      id: String(id ?? "").trim(),
      template: String(template ?? "").trim(),
      title: String(title ?? "").trim(),
      ...(isText(agent) && { agent: agent.trim() }),
      dependsOn: textList(depends_on) ? depends_on.map((d) => d.trim()) : [],
      ...(gate === "human" && { gate: "human" as const }),
      acceptance: textList(acceptance) ? acceptance : [],
    });
  });
  if (errors.length > 0) return { errors };
  return {
    draft: {
      size: (size as string).trim(),
      rationale: (rationale as string).trim(),
      risks: textList(risks) ? risks : [],
      steps: out,
      ...(isText(reason) && { reason: reason.trim() }),
    },
  };
}

/** The ids of a cycle among `steps`, or undefined when they form a DAG (Kahn's algorithm). */
export function findCycle(steps: PlanStep[]): string[] | undefined {
  const ids = new Set(steps.map((s) => s.id));
  const indegree = new Map(steps.map((s) => [s.id, 0]));
  for (const s of steps) {
    for (const d of s.dependsOn) {
      if (ids.has(d)) indegree.set(s.id, (indegree.get(s.id) ?? 0) + 1);
    }
  }
  const ready = steps.filter((s) => indegree.get(s.id) === 0).map((s) => s.id);
  let seen = 0;
  while (ready.length > 0) {
    const id = ready.pop() as string;
    seen += 1;
    for (const s of steps) {
      if (!s.dependsOn.includes(id)) continue;
      const left = (indegree.get(s.id) ?? 0) - 1;
      indegree.set(s.id, left);
      if (left === 0) ready.push(s.id);
    }
  }
  if (seen === steps.length) return undefined;
  return steps.filter((s) => (indegree.get(s.id) ?? 0) > 0).map((s) => s.id);
}

/** Every step that depends on `id`, directly or not. */
function after(steps: PlanStep[], id: string): PlanStep[] {
  const out = new Set<string>();
  const queue = [id];
  while (queue.length > 0) {
    const at = queue.shift() as string;
    for (const s of steps) {
      if (s.dependsOn.includes(at) && !out.has(s.id)) {
        out.add(s.id);
        queue.push(s.id);
      }
    }
  }
  return steps.filter((s) => out.has(s.id));
}

/** The agent a step goes to: its own, else its template's; undefined means the lead does it. */
export function stepAgent(
  step: PlanStep,
  st: AdaptiveSettings,
): string | undefined {
  return step.agent ?? st.library.find((t) => t.name === step.template)?.agent;
}

export type CheckContext = {
  settings: AdaptiveSettings;
  agentExists: (id: string) => boolean;
  /** The stored plan this draft would revise, if any. */
  previous?: StoredPlan;
  /** The status of each step of the previous version. */
  statuses?: Record<string, StepStatus>;
};

/** What is wrong with `draft`; empty when it may be stored. */
export function checkPlan(draft: PlanDraft, ctx: CheckContext): string[] {
  const { settings: st } = ctx;
  const errors: string[] = [];
  if (!st.sizes.includes(draft.size)) {
    errors.push(`size '${draft.size}' is not one of ${st.sizes.join(", ")}`);
  }
  if (draft.steps.length > st.maxSteps) {
    errors.push(
      `${draft.steps.length} steps is more than max_steps ${st.maxSteps}`,
    );
  }
  const ids = new Set<string>();
  for (const s of draft.steps) {
    if (!STEP_ID.test(s.id)) {
      errors.push(`step id '${s.id}' must be lowercase letters, digits or -`);
    }
    if (ids.has(s.id)) errors.push(`step id '${s.id}' is used twice`);
    ids.add(s.id);
    if (!st.library.some((t) => t.name === s.template)) {
      errors.push(
        `step ${s.id}: template '${s.template}' is not in the library (${st.library.map((t) => t.name).join(", ")})`,
      );
    }
    const agent = stepAgent(s, st);
    if (agent !== undefined && !ctx.agentExists(agent)) {
      errors.push(`step ${s.id}: agent '${agent}' does not exist`);
    }
  }
  for (const s of draft.steps) {
    for (const d of s.dependsOn) {
      if (d === s.id) errors.push(`step ${s.id} depends on itself`);
      else if (!ids.has(d))
        errors.push(`step ${s.id} depends on '${d}', which is not a step`);
    }
  }
  const cycle = findCycle(draft.steps);
  if (cycle) errors.push(`depends_on has a cycle among ${cycle.join(", ")}`);
  if (
    st.reviewFrom !== undefined &&
    st.sizes.indexOf(draft.size) >= st.sizes.indexOf(st.reviewFrom)
  ) {
    const kind = (s: PlanStep) => st.library.find((t) => t.name === s.template);
    for (const s of draft.steps.filter((x) => kind(x)?.writes)) {
      if (!after(draft.steps, s.id).some((x) => kind(x)?.checks)) {
        errors.push(
          `step ${s.id} changes things and nothing checks it: from size ${st.reviewFrom} on, add a checking step that depends on it`,
        );
      }
    }
  }
  if (ctx.previous) {
    if (draft.reason === undefined) {
      errors.push("a revision needs 'reason': why the plan changes");
    }
    const last = ctx.previous.revisions.at(-1);
    for (const old of last?.steps ?? []) {
      const status = ctx.statuses?.[old.id] ?? "pending";
      if (status !== "done" && status !== "running") continue;
      const now = draft.steps.find((s) => s.id === old.id);
      if (
        !now ||
        now.template !== old.template ||
        stepAgent(now, st) !== stepAgent(old, st)
      ) {
        errors.push(
          `step ${old.id} is ${status}: a revision keeps it with the same template and agent`,
        );
      }
    }
  }
  return errors;
}

/**
 * The approval state a new version starts in. A version that needs no approval
 * is `not-required`. A revision of an approved plan stays approved when it adds
 * no agent, no human gate and no size; otherwise it waits for approval again.
 */
export function approvalFor(
  draft: PlanDraft,
  st: AdaptiveSettings,
  previous?: StoredPlan,
): ApprovalChange {
  if (!needsApproval(st, draft.size)) return { approval: "not-required" };
  const last = previous?.revisions.at(-1);
  if (!previous || !last || previous.approval !== "approved") {
    return { approval: "pending" };
  }
  const agents = new Set(last.steps.map((s) => stepAgent(s, st)));
  const gates = last.steps.filter((s) => s.gate).length;
  const grows =
    draft.steps.some((s) => !agents.has(stepAgent(s, st))) ||
    draft.steps.filter((s) => s.gate).length > gates ||
    st.sizes.indexOf(draft.size) > st.sizes.indexOf(last.size);
  if (grows) return { approval: "pending" };
  return {
    approval: "approved",
    by: previous.approvalBy ?? "carried",
    note: `carried from v${previous.approvedVersion ?? last.version}: no new agent, gate or size`,
    version: previous.version + 1,
  };
}
