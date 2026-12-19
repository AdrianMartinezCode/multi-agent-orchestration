// Reads `evals/rubrics/*.md` of a project (ADR 0162 §5); the rules are in
// domain/rubric.ts. One broken file never hides another.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { splitFrontmatter } from "../../../adapters/definitions/frontmatter.ts";
import { AgentConfigError } from "../../../core/domain/agent-config/errors.ts";
import { parseRubric, type Rubric } from "../domain/rubric.ts";

export type RubricLoad = {
  rubrics: Map<string, Rubric>;
  errors: AgentConfigError[];
};

/** Every valid rubric by name, and an error for each file that is not (no folder = none). */
export function loadRubrics(definitionsDir: string): RubricLoad {
  const dir = join(definitionsDir, "evals", "rubrics");
  const load: RubricLoad = { rubrics: new Map(), errors: [] };
  if (!existsSync(dir)) return load;
  let files: string[];
  try {
    files = readdirSync(dir)
      .filter((f) => f.endsWith(".md"))
      .sort();
  } catch (err) {
    load.errors.push(
      new AgentConfigError(
        dir,
        null,
        `cannot read rubrics folder: ${(err as Error).message}`,
      ),
    );
    return load;
  }
  for (const f of files) {
    const file = join(dir, f);
    try {
      const text = readFileSync(file, "utf8");
      const rubric = parseRubric(file, text, splitFrontmatter(text, file));
      load.rubrics.set(rubric.name, rubric);
    } catch (err) {
      load.errors.push(
        err instanceof AgentConfigError
          ? err
          : new AgentConfigError(file, null, (err as Error).message),
      );
    }
  }
  return load;
}
