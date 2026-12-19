// One rubric, `evals/rubrics/<name>.md` (ADR 0162 §5): what a judge applies to
// one item. Parsing follows ADR 0011 like case.ts: every problem is an
// AgentConfigError naming the file. The folder is read in adapters/rubrics.ts.
import { AgentConfigError } from "../../../core/domain/agent-config/errors.ts";
import { blobSha } from "./judge.ts";

export type Rubric = {
  /** Equals the file name without `.md`. */
  name: string;
  description: string;
  /** The whole file, which the judge reads. */
  text: string;
  /** The git blob sha of `text`: the rubric's version. */
  sha: string;
};

/** The sections every rubric has, in this order. */
export const RUBRIC_SECTIONS = [
  "## Pass",
  "## Fail",
  "## Not a failure",
  "## Examples",
  "## Output",
] as const;

const KEYS = ["name", "description"];

/** The rubric in `file`, given its whole `text` and the frontmatter split of it; throws an `AgentConfigError`. */
export function parseRubric(
  file: string,
  text: string,
  { data, body }: { data: unknown; body: string },
): Rubric {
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
  const field = (key: string): string => {
    const v = raw[key];
    if (typeof v !== "string" || v.trim() === "") {
      fail(key, "must be a non-empty string");
    }
    return (v as string).trim();
  };
  const name = field("name");
  const expected = (file.split("/").pop() ?? "").replace(/\.md$/, "");
  if (name !== expected) fail("name", `must equal the file name "${expected}"`);
  const description = field("description");
  if (description.includes("\n")) fail("description", "must be one line");

  const headings = new Set(body.split(/\r?\n/).map((line) => line.trimEnd()));
  for (const section of RUBRIC_SECTIONS) {
    if (!headings.has(section))
      fail(null, `is missing the section "${section}"`);
  }
  return { name, description, text, sha: blobSha(text) };
}
