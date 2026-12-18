// What an adaptive workflow's frontmatter says (ADR 0120): the root keys of
// `WORKFLOW.md` with their defaults, and the step library (files with `when:`).
// `readAdaptive` throws an AgentConfigError naming file and field.
import { join } from "node:path";
import { AgentConfigError } from "../agent-config/errors.ts";
import { qualified } from "../plugin-ids.ts";
import type { Workflow, WorkflowFile } from "./workflow.ts";

export const APPROVAL_POLICIES = ["always", "above-size", "never"] as const;
export type ApprovalPolicy = (typeof APPROVAL_POLICIES)[number];

export const COSTS = ["low", "medium", "high"] as const;
export type StepCost = (typeof COSTS)[number];

export const DEFAULT_SIZES = ["trivial", "small", "medium", "large"];
export const DEFAULT_MAX_STEPS = 10;
const MAX_STEPS_LIMIT = 30;
const ID = /^[a-z0-9-]+$/;
/** A `planner:` as written: an agent's name, or `<plugin>.<name>` (ADR 0154). */
const AGENT_ID = qualified("[a-z0-9-]+");

export type StepTemplate = {
  /** The file name: what a plan step's `template` names. */
  name: string;
  path: string;
  description: string;
  /** What tasks need this step. */
  when: string;
  agent?: string;
  gate?: "human";
  cost?: StepCost;
  /** The step changes code or files. */
  writes: boolean;
  /** The step checks another step's work (review, verify, ui-check). */
  checks: boolean;
};

export type AdaptiveSettings = {
  planner?: string;
  maxSteps: number;
  approval: ApprovalPolicy;
  /** With `above-size`: sizes after this one need approval. */
  approveAbove?: string;
  /** Smallest first. */
  sizes: string[];
  /** From this size on, every `writes` step needs a `checks` step after it. */
  reviewFrom?: string;
  library: StepTemplate[];
};

export const ROOT_KEYS = [
  "planner",
  "max_steps",
  "approval",
  "approve_above",
  "sizes",
  "review_from",
] as const;

export const FILE_KEYS = ["when", "cost", "writes", "checks"] as const;

function failer(file: string) {
  return (field: string, problem: string): never => {
    throw new AgentConfigError(file, field, problem);
  };
}

function template(wf: Workflow, f: WorkflowFile): StepTemplate | undefined {
  const fail = failer(join(wf.dir, f.path));
  const { when, cost, writes, checks } = f.extra;
  if (when === undefined) {
    for (const key of ["cost", "writes", "checks"]) {
      if (f.extra[key] !== undefined) {
        fail(key, "only a step template (a file with when:) may carry it");
      }
    }
    return undefined;
  }
  if (typeof when !== "string" || when.trim() === "") {
    fail("when", "must be a non-empty string: what tasks need this step");
  }
  if (cost !== undefined && !COSTS.includes(cost as StepCost)) {
    fail("cost", `must be one of ${COSTS.join(", ")}`);
  }
  for (const [key, v] of [
    ["writes", writes],
    ["checks", checks],
  ] as const) {
    if (v !== undefined && typeof v !== "boolean")
      fail(key, "must be true or false");
  }
  return {
    name: f.name,
    path: f.path,
    description: f.description,
    when: (when as string).trim(),
    ...(f.agent !== undefined && { agent: f.agent }),
    ...(f.gate !== undefined && { gate: f.gate }),
    ...(cost !== undefined && { cost: cost as StepCost }),
    writes: writes === true,
    checks: checks === true,
  };
}

/** The settings and library of an adaptive workflow, with defaults. */
export function readAdaptive(wf: Workflow): AdaptiveSettings {
  const fail = failer(join(wf.dir, "WORKFLOW.md"));
  const s = wf.settings;
  let sizes = DEFAULT_SIZES;
  if (s.sizes !== undefined) {
    if (
      !Array.isArray(s.sizes) ||
      s.sizes.length === 0 ||
      s.sizes.some((x) => typeof x !== "string" || !ID.test(x)) ||
      new Set(s.sizes).size !== s.sizes.length
    ) {
      fail("sizes", "must be a list of different names, smallest first");
    }
    sizes = s.sizes as string[];
  }
  const size = (key: string): string | undefined => {
    const v = s[key];
    if (v === undefined) return undefined;
    if (typeof v !== "string" || !sizes.includes(v)) {
      fail(key, `must be one of the sizes: ${sizes.join(", ")}`);
    }
    return v as string;
  };
  if (
    s.planner !== undefined &&
    (typeof s.planner !== "string" || !AGENT_ID.test(s.planner))
  ) {
    fail("planner", "must be an agent id");
  }
  let maxSteps = DEFAULT_MAX_STEPS;
  if (s.max_steps !== undefined) {
    if (
      !Number.isInteger(s.max_steps) ||
      (s.max_steps as number) < 1 ||
      (s.max_steps as number) > MAX_STEPS_LIMIT
    ) {
      fail("max_steps", `must be a whole number from 1 to ${MAX_STEPS_LIMIT}`);
    }
    maxSteps = s.max_steps as number;
  }
  const approval = (s.approval ?? "always") as ApprovalPolicy;
  if (!APPROVAL_POLICIES.includes(approval)) {
    fail("approval", `must be one of ${APPROVAL_POLICIES.join(", ")}`);
  }
  const approveAbove = size("approve_above");
  if (approval === "above-size" && approveAbove === undefined) {
    fail("approve_above", "is needed with approval: above-size");
  }
  if (approval !== "above-size" && approveAbove !== undefined) {
    fail("approve_above", "is only read with approval: above-size");
  }
  const reviewFrom = size("review_from");
  const library = wf.files
    .map((f) => template(wf, f))
    .filter((t): t is StepTemplate => t !== undefined);
  if (library.length === 0) {
    fail("kind", "an adaptive workflow needs step templates: files with when:");
  }
  return {
    ...(s.planner !== undefined && { planner: s.planner as string }),
    maxSteps,
    approval,
    ...(approveAbove !== undefined && { approveAbove }),
    sizes,
    ...(reviewFrom !== undefined && { reviewFrom }),
    library,
  };
}

/** Whether a plan of `size` needs approval under the workflow's policy. */
export function needsApproval(st: AdaptiveSettings, size: string): boolean {
  if (st.approval === "always") return true;
  if (st.approval === "never") return false;
  return st.sizes.indexOf(size) > st.sizes.indexOf(st.approveAbove as string);
}
