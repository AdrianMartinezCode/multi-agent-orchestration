// A maker, one or more verifiers, repeated until every verifier passes or a
// limit is hit (ADR 0122, ADR 0119). The lead runs the loop from the router's
// note; the page derives the loop's state from the run's subtasks.

import type { Store } from "../../../../ports/store/store.ts";
import type { Task } from "../../../../ports/store/task.ts";
import {
  type LoopRunView,
  loopIterations,
  loopPhase,
  loopRuns,
} from "../../../../workflow-kinds/verification-loop-runs.ts";
import type { Workflow, WorkflowFile } from "../../../../workflow-load.ts";
import { AgentConfigError } from "../../agent-config/errors.ts";
import type { KindRunStep, KindViewContext, WorkflowKindDef } from "./types.ts";

/** Iterations when `max_iterations` is absent (Aider and CrewAI also stop at 3). */
export const DEFAULT_MAX_ITERATIONS = 3;
/** The hard cap on `max_iterations`. */
export const MAX_ITERATIONS_CAP = 5;

export const ON_EXHAUSTED = [
  "escalate",
  "fail",
  "accept-with-findings",
] as const;
export type OnExhausted = (typeof ON_EXHAUSTED)[number];

export const ROLES = ["maker", "verifier"] as const;
export type Role = (typeof ROLES)[number];
export const CHECKS = ["model", "executable"] as const;
export type Check = (typeof CHECKS)[number];

/** The loop's settings, with defaults filled in. */
export type LoopSettings = {
  maxIterations: number;
  onExhausted: OnExhausted;
  budgetUsd?: number;
  protectedPaths: string[];
};

/** One root file that has a role. */
export type LoopFile = {
  file: string;
  role: Role;
  agent: string;
  /** A verifier's kind of check; `model` when absent. */
  check?: Check;
  /** The workflow file holding the criteria, relative to the folder. */
  criteria?: string;
};

/** `kindView` of a verification-loop workflow in `GET /api/workflows/:name`. */
export type VerificationLoopView = {
  settings: LoopSettings;
  maker: LoopFile;
  verifiers: LoopFile[];
  runs: LoopRunView[];
};

export function loopSettings(wf: Workflow): LoopSettings {
  const s = wf.settings;
  return {
    maxIterations:
      (s.max_iterations as number | undefined) ?? DEFAULT_MAX_ITERATIONS,
    onExhausted: (s.on_exhausted as OnExhausted | undefined) ?? "escalate",
    ...(s.budget_usd !== undefined && { budgetUsd: s.budget_usd as number }),
    protectedPaths: (s.protected_paths as string[] | undefined) ?? [],
  };
}

/** The root files with a role, the maker first, then verifiers in router order. */
export function loopFiles(wf: Workflow): {
  maker: LoopFile;
  verifiers: LoopFile[];
} {
  const roled = wf.files
    .filter((f) => f.group === "" && f.extra.role !== undefined)
    .sort(
      (a, b) =>
        (a.order ?? Number.POSITIVE_INFINITY) -
          (b.order ?? Number.POSITIVE_INFINITY) || (a.name < b.name ? -1 : 1),
    )
    .map(toLoopFile);
  const maker = roled.find((f) => f.role === "maker");
  if (!maker) throw new Error(`workflow ${wf.name} has no maker`);
  return { maker, verifiers: roled.filter((f) => f.role === "verifier") };
}

function toLoopFile(f: WorkflowFile): LoopFile {
  const role = f.extra.role as Role;
  return {
    file: f.path,
    role,
    agent: f.agent ?? "",
    ...(role === "verifier" && {
      check: (f.extra.check as Check | undefined) ?? "model",
    }),
    ...(f.extra.criteria !== undefined && {
      criteria: f.extra.criteria as string,
    }),
  };
}

function check(wf: Workflow): void {
  const root = `${wf.dir}/WORKFLOW.md`;
  const fail = (file: string, field: string | null, problem: string) => {
    throw new AgentConfigError(file, field, problem);
  };
  const s = wf.settings;
  if (s.max_iterations !== undefined) {
    const n = s.max_iterations;
    if (!Number.isInteger(n) || (n as number) < 1) {
      fail(root, "max_iterations", "must be a whole number from 1");
    }
    if ((n as number) > MAX_ITERATIONS_CAP) {
      fail(root, "max_iterations", `must be at most ${MAX_ITERATIONS_CAP}`);
    }
  }
  if (
    s.on_exhausted !== undefined &&
    !ON_EXHAUSTED.includes(s.on_exhausted as OnExhausted)
  ) {
    fail(root, "on_exhausted", `must be one of ${ON_EXHAUSTED.join(", ")}`);
  }
  if (s.budget_usd !== undefined) {
    const b = s.budget_usd;
    if (typeof b !== "number" || !Number.isFinite(b) || b <= 0) {
      fail(root, "budget_usd", "must be a positive number of dollars");
    }
  }
  if (s.protected_paths !== undefined) {
    const p = s.protected_paths;
    if (
      !Array.isArray(p) ||
      p.some((x) => typeof x !== "string" || x.trim() === "")
    ) {
      fail(root, "protected_paths", "must be a list of paths or globs");
    }
  }
  const paths = new Set(wf.files.map((f) => f.path));
  const makers: WorkflowFile[] = [];
  const verifiers: WorkflowFile[] = [];
  for (const f of wf.files) {
    const file = `${wf.dir}/${f.path}`;
    const { role, check: kind, criteria } = f.extra;
    if (role !== undefined) {
      if (!ROLES.includes(role as Role)) {
        fail(file, "role", `must be one of ${ROLES.join(", ")}`);
      }
      if (f.group !== "") {
        fail(file, "role", "only a file at the workflow's root has a role");
      }
      if (f.agent === undefined) {
        fail(file, "agent", `a ${role} names the agent that does it`);
      }
      (role === "maker" ? makers : verifiers).push(f);
    }
    if (kind !== undefined) {
      if (role !== "verifier") fail(file, "check", "only a verifier has one");
      if (!CHECKS.includes(kind as Check)) {
        fail(file, "check", `must be one of ${CHECKS.join(", ")}`);
      }
    }
    if (criteria !== undefined) {
      if (role === undefined)
        fail(file, "criteria", "only a maker or verifier has criteria");
      if (typeof criteria !== "string" || !paths.has(criteria)) {
        fail(file, "criteria", "must be the path of a file of this workflow");
      }
      const target = wf.files.find((g) => g.path === criteria);
      if (target?.extra.role !== undefined) {
        fail(file, "criteria", `"${criteria}" is a step, not criteria`);
      }
    }
  }
  if (makers.length !== 1) {
    fail(
      root,
      "role",
      `a verification loop has exactly one file with role: maker (found ${makers.length})`,
    );
  }
  if (verifiers.length === 0) {
    fail(
      root,
      "role",
      "a verification loop has at least one file with role: verifier",
    );
  }
  const maker = makers[0] as WorkflowFile;
  for (const v of verifiers) {
    if (v.agent === maker.agent) {
      fail(
        `${wf.dir}/${v.path}`,
        "agent",
        `a verifier is not the maker's agent (${maker.agent}): it checks with a fresh context`,
      );
    }
  }
}

function routerNote(wf: Workflow): string {
  const s = loopSettings(wf);
  const { maker, verifiers } = loopFiles(wf);
  const vlist = verifiers
    .map((v) => `\`${v.file}\` (${v.agent}, ${v.check} check)`)
    .join(", ");
  const head = (file: string) =>
    `Workflow: ${wf.name}, file: ${file}, iteration: <n>/${s.maxIterations}`;
  const exhausted: Record<OnExhausted, string> = {
    escalate:
      "ask your caller with `update_task` (state `input-required`; `ask_human` when you have none): the last artifact, the open blocking findings and one line per iteration. Offer Accept, One more iteration and Stop. End your turn.",
    fail: "end your turn with the task failed: the open blocking findings and one line per iteration.",
    "accept-with-findings":
      "go on as if it passed, and put the open blocking findings first in your report.",
  };
  const lines = [
    "## How to run this loop",
    `Maker: \`${maker.file}\` (${maker.agent}). Verifiers: ${vlist}. At most ${s.maxIterations} iterations.`,
    `1. **Make.** Hand \`${maker.file}\` to ${maker.agent} with \`create_task\`. The input's first line is \`${head(maker.file)}\`.${maker.criteria ? ` Include the criteria file \`${maker.criteria}\` as written.` : ""}${s.protectedPaths.length > 0 ? ` Say: "Do not change ${s.protectedPaths.join(", ")}."` : ""}`,
    `2. **Verify.** When the maker reports, hand every verifier file to its agent at the same time, each a fresh task whose first line is \`${head("<verifier file>")}\`. Give a verifier only the artifact (branch, files, output), the criteria and its file's text: never the maker's reasoning, earlier verdicts or the other verifiers' results.`,
    "3. **Verdict.** Ask each verifier to start its result with `Verdict: pass`, `Verdict: fail` or `Verdict: unknown`, then one finding per line: `- [blocking] <where> — <what> (<criterion>)` or `- [minor] …`. An executable check runs the command itself and quotes the command and its exit code; a model check judges the criteria it can't run.",
    "4. **Pass** when every verifier says `pass`. Minor findings never block; keep them for the report. An `unknown` is not a pass: settle what it lacked (a missing branch, a denied command) and ask that verifier again, or count it as a fail.",
    `5. **Fix.** Otherwise, while the iteration is below ${s.maxIterations}, hand \`${maker.file}\` to ${maker.agent} again with the artifact, only the blocking findings, and "fix only these", as iteration n+1. Then verify again from step 2.`,
    "6. **No progress.** Stop early when the blocking findings are the same as the iteration before: another round will not help.",
    `7. **Exhausted or stuck** (on_exhausted: ${s.onExhausted}): ${exhausted[s.onExhausted]}`,
  ];
  if (s.budgetUsd !== undefined) {
    lines.push(
      `Budget: the loop's tasks together spend at most $${s.budgetUsd}; when the next iteration would pass it, treat the loop as exhausted.`,
    );
  }
  if (s.protectedPaths.length > 0) {
    lines.push(
      `Protected: ${s.protectedPaths.join(", ")}. Tell every verifier that a change to these is a blocking finding.`,
    );
  }
  return lines.join("\n");
}

function view(wf: Workflow, ctx: KindViewContext): VerificationLoopView {
  const settings = loopSettings(wf);
  const files = loopFiles(wf);
  return {
    settings,
    ...files,
    runs: loopRuns(ctx.runs, ctx.store.tasks, files, settings),
  };
}

/** An open run's step chip: `verify 2/3` (the iteration of the cap). */
function runStep(
  wf: Workflow,
  task: Task,
  store: Pick<Store, "tasks">,
): KindRunStep | undefined {
  const iterations = loopIterations(
    store.tasks.children(task.id),
    loopFiles(wf),
  );
  const at = loopPhase(iterations);
  if (!at) return undefined;
  return {
    step: at.phase,
    stepIndex: at.n,
    steps: loopSettings(wf).maxIterations,
  };
}

export const verificationLoop: WorkflowKindDef = {
  rootKeys: ["max_iterations", "on_exhausted", "budget_usd", "protected_paths"],
  fileKeys: ["role", "check", "criteria"],
  check,
  routerNote,
  view,
  runStep,
};
