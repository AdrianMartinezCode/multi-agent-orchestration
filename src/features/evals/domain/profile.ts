// One eval profile, `evals/profiles/<name>.md` (ADR 0162 §3). Parsing follows
// ADR 0011: hand-written checks, every problem an AgentConfigError naming the
// file and the field. The folder is read in adapters/profiles.ts.
import { AgentConfigError } from "../../../core/domain/agent-config/errors.ts";

/** The scorecard dimensions computed from stored traces (ADR 0162 §2). */
export const SCORECARD_DIMENSIONS = [
  "success",
  "rating",
  "verified",
  "policy",
  "efficiency",
  "collaboration",
] as const;

export const GRADERS = ["code", "judge", "human"] as const;
export const VALUES = ["rate", "number"] as const;

export type Grader = (typeof GRADERS)[number];

/** A role dimension: what grades it and whether it is a pass rate or a number. */
export type Dimension = {
  name: string;
  grader: Grader;
  /** The code check that grades it, when `grader` is `code`. */
  check?: string;
  /** The rubric that judges it; required when `grader` is `judge`. */
  rubric?: string;
  value: (typeof VALUES)[number];
};

export type Profile = {
  /** Equals the file name without `.md`. */
  name: string;
  description: string;
  /** The universal dimensions that apply, from `SCORECARD_DIMENSIONS`. */
  scorecard: string[];
  dimensions: Dimension[];
  /** Rubrics that judge a sample of the target's real tasks. */
  rubrics: string[];
};

const KEYS = ["name", "description", "scorecard", "dimensions", "rubrics"];
const DIMENSION_KEYS = ["name", "grader", "check", "rubric", "value"];
const NAME = /^[a-z][a-z0-9-]*$/;

const isText = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";
const isTextList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every(isText);

/** The profile in `file`, given its frontmatter; throws an `AgentConfigError`. */
export function parseProfile(
  file: string,
  { data }: { data: unknown; body: string },
): Profile {
  const fail = (field: string | null, problem: string): never => {
    throw new AgentConfigError(file, field, problem);
  };
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    fail(null, "frontmatter must be a YAML mapping");
  }
  const raw = data as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!KEYS.includes(key)) {
      fail(key, `unknown key (expected ${KEYS.join(", ")})`);
    }
  }
  const text = (field: string): string => {
    const v = raw[field];
    if (!isText(v)) fail(field, "must be a non-empty string");
    return (v as string).trim();
  };
  const name = text("name");
  const expected = (file.split("/").pop() ?? "").replace(/\.md$/, "");
  if (name !== expected) {
    fail("name", `must equal the file name "${expected}"`);
  }
  const description = text("description");
  if (description.includes("\n")) fail("description", "must be one line");

  const scorecard = raw.scorecard;
  if (!isTextList(scorecard)) {
    fail("scorecard", "must be a list of dimension names");
  }
  const dims = (scorecard as string[]).map((d) => d.trim());
  for (const d of dims) {
    if (!(SCORECARD_DIMENSIONS as readonly string[]).includes(d)) {
      fail(
        "scorecard",
        `"${d}" is not a scorecard dimension (${SCORECARD_DIMENSIONS.join(", ")})`,
      );
    }
  }
  const twice = dims.find((d, i) => dims.indexOf(d) !== i);
  if (twice !== undefined) fail("scorecard", `"${twice}" is listed twice`);

  const written = raw.dimensions ?? [];
  if (!Array.isArray(written)) {
    fail("dimensions", "must be a list of dimensions");
  }
  const dimensions = (written as unknown[]).map((entry, i) =>
    parseDimension(entry, i, fail),
  );
  const dup = dimensions.find(
    (d, i) => dimensions.findIndex((o) => o.name === d.name) !== i,
  );
  if (dup) fail("dimensions", `"${dup.name}" is listed twice`);

  const rubrics = raw.rubrics ?? [];
  if (!isTextList(rubrics)) fail("rubrics", "must be a list of rubric names");

  return {
    name,
    description,
    scorecard: dims,
    dimensions,
    rubrics: (rubrics as string[]).map((r) => r.trim()),
  };
}

/**
 * Every rubric the profile names (in `rubrics:` or on a judge dimension) must
 * be one of `known`, the rubrics that have a file; throws an `AgentConfigError`.
 */
export function checkRubricNames(
  file: string,
  profile: Profile,
  known: ReadonlySet<string>,
): void {
  const have = `${known.size} rubric(s): ${[...known].sort().join(", ") || "none"}`;
  for (const d of profile.dimensions) {
    if (d.rubric !== undefined && !known.has(d.rubric)) {
      throw new AgentConfigError(
        file,
        "dimensions",
        `dimension "${d.name}" names the rubric "${d.rubric}", which has no file in evals/rubrics (${have})`,
      );
    }
  }
  const missing = profile.rubrics.find((r) => !known.has(r));
  if (missing !== undefined) {
    throw new AgentConfigError(
      file,
      "rubrics",
      `names the rubric "${missing}", which has no file in evals/rubrics (${have})`,
    );
  }
}

/** One entry of `dimensions:`; problems are reported on the `dimensions` field. */
function parseDimension(
  entry: unknown,
  index: number,
  fail: (field: string | null, problem: string) => never,
): Dimension {
  const at = `dimension #${index + 1}`;
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    return fail("dimensions", `${at} must be a mapping`);
  }
  const raw = entry as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!DIMENSION_KEYS.includes(key)) {
      fail(
        "dimensions",
        `${at}: unknown key "${key}" (expected ${DIMENSION_KEYS.join(", ")})`,
      );
    }
  }
  if (!isText(raw.name) || !NAME.test(raw.name.trim())) {
    fail("dimensions", `${at}: name must be lowercase letters, digits or -`);
  }
  const name = (raw.name as string).trim();
  const label = `dimension "${name}"`;
  if (!(GRADERS as readonly unknown[]).includes(raw.grader)) {
    fail(
      "dimensions",
      `${label}: grader must be one of: ${GRADERS.join(", ")}`,
    );
  }
  const grader = raw.grader as Grader;
  const value = raw.value ?? "rate";
  if (!(VALUES as readonly unknown[]).includes(value)) {
    fail("dimensions", `${label}: value must be one of: ${VALUES.join(", ")}`);
  }
  for (const key of ["check", "rubric"] as const) {
    if (raw[key] !== undefined && !isText(raw[key])) {
      fail("dimensions", `${label}: ${key} must be a non-empty string`);
    }
  }
  if (grader === "judge" && raw.rubric === undefined) {
    fail("dimensions", `${label}: a judge dimension needs a rubric`);
  }
  return {
    name,
    grader,
    ...(raw.check !== undefined && { check: (raw.check as string).trim() }),
    ...(raw.rubric !== undefined && { rubric: (raw.rubric as string).trim() }),
    value: value as Dimension["value"],
  };
}
