// Reads `evals/profiles/*.md` of the project that owns `agentsDir` (ADR 0162 §3);
// the rules are in domain/profile.ts. One broken file never hides another.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { splitFrontmatter } from "../../../adapters/definitions/frontmatter.ts";
import { AgentConfigError } from "../../../core/domain/agent-config/errors.ts";
import { corePluginRoot } from "../../../core/domain/plugin-root.ts";
import {
  checkRubricNames,
  type Profile,
  parseProfile,
} from "../domain/profile.ts";
import { loadRubrics } from "./rubrics.ts";

export type ProfileLoad = { profiles: Profile[]; errors: AgentConfigError[] };

/** `evals/profiles/` next to `agents/`; plugins have none yet (ADR 0162 §9). */
export const profilesDirFor = (agentsDir: string): string =>
  join(corePluginRoot(agentsDir).definitionsDir, "evals", "profiles");

/** Every valid profile by file name, and an error for each file that is not (no folder = none). */
export function loadProfiles(agentsDir: string): ProfileLoad {
  const dir = profilesDirFor(agentsDir);
  const load: ProfileLoad = { profiles: [], errors: [] };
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
        `cannot read profiles folder: ${(err as Error).message}`,
      ),
    );
    return load;
  }
  const known = new Set(
    loadRubrics(corePluginRoot(agentsDir).definitionsDir).rubrics.keys(),
  );
  for (const f of files) {
    const file = join(dir, f);
    try {
      const profile = parseProfile(
        file,
        splitFrontmatter(readFileSync(file, "utf8"), file),
      );
      checkRubricNames(file, profile, known);
      load.profiles.push(profile);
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
