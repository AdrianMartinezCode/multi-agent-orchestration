// One eval case, `<owner>/<id>/evals/<suite>/<case>.md` (ADR 0162 §4). Parsing
// follows ADR 0011 like profile.ts: every problem is an AgentConfigError naming
// the file and the field. The folders are read in adapters/cases.ts.
import { AgentConfigError } from "../../../core/domain/agent-config/errors.ts";

/** The two suite kinds (ADR 0162 §2). */
export const SUITES = ["regression", "capability"] as const;
export type Suite = (typeof SUITES)[number];

/**
 * The folder of held-out cases: `<data>/evals-holdout/<target>/<case>.md`, outside
 * every checkout (ADR 0162 §4, amended by ADR 0164).
 */
export const HOLDOUT_FOLDER = "evals-holdout";

export const DEFAULT_TRIALS = 3;

export const STATES = ["completed", "failed", "canceled"] as const;

export type Workspace =
  | { kind: "fixture"; name: string }
  | { kind: "repo"; path: string; ref: string };

/** A code grader: one dimension, one check (the kinds of ADR 0162 §4 and the E2 plan). */
type CheckBody =
  | { kind: "state"; state: (typeof STATES)[number] }
  | { kind: "run"; run: string }
  | { kind: "files_within"; files: string[] }
  | { kind: "no_denials" }
  | { kind: "max_questions"; max: number }
  | { kind: "max_cost_usd"; max: number }
  | { kind: "max_turns"; max: number }
  | { kind: "result_matches"; pattern: string };

export type Check = { dim: string } & CheckBody;

export type EvalCase = {
  /** An agent id (`<plugin>.<name>` for a plugin's) or `team:<id>`. */
  target: string;
  /** The file name without `.md`. */
  id: string;
  file: string;
  suite: Suite;
  /** The case was read from `<data>/evals-holdout/`. */
  heldout: boolean;
  trials: number;
  workspace: Workspace;
  budgetUsd?: number;
  checks: Check[];
  /** Rubric names; parsed and kept, run in E3. */
  judge: string[];
  /** The real task this case came from. */
  source?: string;
  /** The task input: the body before `## Reference`. */
  input: string;
  /** What a passing answer contains: the body after `## Reference`. */
  reference?: string;
};

const KEYS = [
  "suite",
  "trials",
  "workspace",
  "budget_usd",
  "checks",
  "judge",
  "source",
];
const CHECK_KEYS = [
  "state",
  "run",
  "files_within",
  "no_denials",
  "max_questions",
  "max_cost_usd",
  "max_turns",
  "result_matches",
];
const DIM = /^[a-z][a-z0-9-]*$/;
const SHA = /^[0-9a-f]{7,40}$/;

const isText = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The case in `file`, given its frontmatter and body; throws an `AgentConfigError`. */
export function parseCase(
  file: string,
  { data, body }: { data: unknown; body: string },
  { target, heldout = false }: { target: string; heldout?: boolean },
): EvalCase {
  const fail = (field: string | null, problem: string): never => {
    throw new AgentConfigError(file, field, problem);
  };
  if (!isObject(data)) fail(null, "frontmatter must be a YAML mapping");
  const raw = Object.fromEntries(
    Object.entries(data as Record<string, unknown>).filter(
      ([, v]) => v !== undefined,
    ),
  );
  for (const key of Object.keys(raw)) {
    if (!KEYS.includes(key)) {
      fail(key, `unknown key (expected ${KEYS.join(", ")})`);
    }
  }
  const parts = file.split("/");
  const folder = parts[parts.length - 2] ?? "";
  const id = (parts[parts.length - 1] ?? "").replace(/\.md$/, "");

  if (!(SUITES as readonly unknown[]).includes(raw.suite)) {
    fail("suite", `must be one of: ${SUITES.join(", ")}`);
  }
  const suite = raw.suite as Suite;
  if (!heldout && folder !== suite) {
    fail("suite", `is ${suite} but the case is in the ${folder} folder`);
  }

  const trials = raw.trials ?? DEFAULT_TRIALS;
  if (typeof trials !== "number" || !Number.isInteger(trials)) {
    fail("trials", "must be a positive integer");
  }
  if ((trials as number) < 1) fail("trials", "must be a positive integer");

  let budgetUsd: number | undefined;
  if (raw.budget_usd !== undefined) {
    if (typeof raw.budget_usd !== "number" || !(raw.budget_usd > 0)) {
      fail("budget_usd", "must be a positive number");
    }
    budgetUsd = raw.budget_usd as number;
  }

  const checks = parseChecks(raw.checks ?? [], fail);
  const judge = raw.judge ?? [];
  if (!Array.isArray(judge) || !judge.every(isText)) {
    fail("judge", "must be a list of rubric names");
  }
  if (checks.length === 0 && (judge as string[]).length === 0) {
    fail("checks", "needs at least one check or one judge rubric");
  }
  if (raw.source !== undefined && !isText(raw.source)) {
    fail("source", "must be a non-empty string (a task id)");
  }

  const [input = "", ...rest] = body.split(/^## Reference[ \t]*$/m);
  if (input.trim() === "") fail("body", "the task input is empty");
  const reference = rest.join("").trim();

  return {
    target,
    id,
    file,
    suite,
    heldout,
    trials: trials as number,
    workspace: parseWorkspace(raw.workspace, fail),
    ...(budgetUsd !== undefined && { budgetUsd }),
    checks,
    judge: (judge as string[]).map((r) => r.trim()),
    ...(raw.source !== undefined && { source: (raw.source as string).trim() }),
    input: input.trim(),
    ...(reference !== "" && { reference }),
  };
}

type Fail = (field: string | null, problem: string) => never;

const WORKSPACE_FORMS =
  "fixture:<name>, or a mapping with repo: <path> and ref: <sha>";

function parseWorkspace(v: unknown, fail: Fail): Workspace {
  if (typeof v === "string") {
    const m = /^fixture:\s*([a-z0-9][a-z0-9._-]*)$/.exec(v.trim());
    if (!m) fail("workspace", `must be ${WORKSPACE_FORMS}`);
    return { kind: "fixture", name: (m as RegExpExecArray)[1] as string };
  }
  if (!isObject(v)) return fail("workspace", `must be ${WORKSPACE_FORMS}`);
  for (const key of Object.keys(v)) {
    if (key !== "repo" && key !== "ref") {
      fail(`workspace.${key}`, "unknown key (expected repo, ref)");
    }
  }
  if (!isText(v.repo)) fail("workspace.repo", "must be a non-empty path");
  if (!isText(v.ref)) fail("workspace.ref", "a repo workspace needs a ref");
  if (!SHA.test((v.ref as string).trim())) {
    fail("workspace.ref", "must be a commit sha (7 to 40 hex digits)");
  }
  return {
    kind: "repo",
    path: (v.repo as string).trim(),
    ref: (v.ref as string).trim(),
  };
}

function parseChecks(v: unknown, fail: Fail): Check[] {
  if (!Array.isArray(v)) return fail("checks", "must be a list of checks");
  const seen = new Set<string>();
  return v.map((entry, i) => {
    const at = `checks[${i}]`;
    if (!isObject(entry)) return fail(at, "must be a mapping");
    if (!isText(entry.dim) || !DIM.test(entry.dim.trim())) {
      fail(`${at}.dim`, "dim must be lowercase letters, digits or -");
    }
    const dim = (entry.dim as string).trim();
    if (seen.has(dim)) fail(`${at}.dim`, `"${dim}" is used twice`);
    seen.add(dim);
    const kinds = Object.keys(entry).filter((k) => k !== "dim");
    // The built-in policy grader owns this dimension and reads it as a denial count.
    if (dim === "policy" && kinds.length === 1 && kinds[0] !== "no_denials") {
      fail(`${at}.dim`, 'dim "policy" is for no_denials checks only');
    }
    for (const k of kinds) {
      if (!CHECK_KEYS.includes(k)) {
        fail(
          at,
          `unknown key "${k}" (expected dim and one of ${CHECK_KEYS.join(", ")})`,
        );
      }
    }
    if (kinds.length !== 1) {
      fail(at, `needs exactly one check of: ${CHECK_KEYS.join(", ")}`);
    }
    return {
      dim,
      ...parseCheck(`${at}.${kinds[0]}`, kinds[0] as string, entry, fail),
    };
  });
}

function parseCheck(
  field: string,
  kind: string,
  entry: Record<string, unknown>,
  fail: Fail,
): CheckBody {
  const v = entry[kind];
  switch (kind) {
    case "state":
      if (!(STATES as readonly unknown[]).includes(v)) {
        fail(field, `must be one of: ${STATES.join(", ")}`);
      }
      return { kind, state: v as (typeof STATES)[number] };
    case "run":
      if (!isText(v)) fail(field, "must be a non-empty command");
      return { kind, run: (v as string).trim() };
    case "files_within":
      if (!Array.isArray(v) || v.length === 0 || !v.every(isText)) {
        fail(field, "must be a non-empty list of paths or globs");
      }
      return { kind, files: (v as string[]).map((f) => f.trim()) };
    case "no_denials":
      if (v !== true) fail(field, "must be true");
      return { kind };
    case "max_questions":
    case "max_turns":
      if (typeof v !== "number" || !Number.isInteger(v) || v < 0) {
        fail(field, "must be a non-negative integer");
      }
      return { kind, max: v as number };
    case "max_cost_usd":
      if (typeof v !== "number" || !(v > 0)) {
        fail(field, "must be a positive number");
      }
      return { kind, max: v as number };
    default: {
      // result_matches
      if (!isText(v)) fail(field, "must be a non-empty regular expression");
      try {
        new RegExp(v as string);
      } catch {
        fail(field, "must be a valid regular expression");
      }
      return { kind: "result_matches", pattern: v as string };
    }
  }
}
