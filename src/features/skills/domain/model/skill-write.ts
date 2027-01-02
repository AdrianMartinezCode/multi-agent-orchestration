// A write of a skill's content, as creating and changing share it: what of the
// files becomes the version, and the check of it against every stored skill.

import { SkillRefusedError } from "../errors/skill-refused.error.ts";
import type { Skill, SkillContent, SkillVersionWrite } from "./skill.ts";
import { checkSkill } from "./skill-check.ts";
import type { CheckedSkill, SkillProblem } from "./skill-check-problem.ts";
import type { SkillSummary } from "./skill-summary.ts";
import type { SkillVersion } from "./skill-version.ts";

/** What a write answers with. */
export type WrittenSkill = {
  readonly skill: Skill;
  readonly version: SkillVersion;
  /** What the check says without refusing; stored nowhere. */
  readonly warnings: readonly SkillProblem[];
};

/** What the files say of the version to be written. */
type ReadContent = Pick<SkillContent, "description" | "files" | "contentHash">;

/** `read` as a version keeps it: of each file, its path and text alone. */
export function versionContent(read: ReadContent): ReadContent {
  const { description, contentHash } = read;
  const files = read.files.map(({ path, text }) => ({ path, text }));
  return { description, contentHash, files };
}

/**
 * The write `make` gives, when nothing refuses it. A refusal of `make` comes in
 * one list with the errors of the check.
 */
export function checkedWrite(
  target: CheckedSkill,
  stored: readonly SkillSummary[],
  make: () => SkillVersionWrite,
): SkillVersionWrite & Pick<WrittenSkill, "warnings"> {
  const others = stored.map(({ skill, description }) => ({
    name: skill.name,
    scope: skill.scope,
    status: skill.status,
    description: description ?? "",
  }));
  const problems = checkSkill(target, others);
  const errors: { at: string; problem: string }[] = problems.filter(
    (p) => p.level === "error",
  );
  try {
    const write = make();
    if (!errors.length) return { ...write, warnings: problems };
  } catch (e) {
    if (!(e instanceof SkillRefusedError)) throw e;
    errors.push(...e.problems);
  }
  throw new SkillRefusedError(errors);
}
