// Which stored version a skill reference means, out of every version that was
// ever published (docs/plan/skill-store/epics.md, "Resolving a name").

import type { Skill } from "./skill.ts";
import { readSkillRef } from "./skill-ref.ts";
import type { SkillScope } from "./skill-scope.ts";

/** A version that was published, with what its skill says now. No files. */
export type PublishedSkillVersion = {
  readonly skillId: string;
  readonly name: string;
  readonly scope: SkillScope;
  readonly status: Skill["status"];
  readonly publishedVersion: number | null;
  readonly version: number;
  readonly description: string;
  readonly contentHash: string;
};

export type ResolvedSkill = Pick<
  PublishedSkillVersion,
  "skillId" | "name" | "version" | "description" | "contentHash"
>;

export type UnresolvedSkill = {
  readonly kind: "absent" | "refused";
  readonly problem: string;
};

const absent = (problem: string): UnresolvedSkill => ({
  kind: "absent",
  problem,
});

const refused = (problem: string): UnresolvedSkill => ({
  kind: "refused",
  problem,
});

/**
 * A skill nobody has published yet is not in `versions`, so it is `absent`,
 * pinned or not: a draft must not stop an agent that loads a skill of the same
 * name from its folder.
 */
export function resolveSkill(
  versions: readonly PublishedSkillVersion[],
  text: string,
): ResolvedSkill | UnresolvedSkill {
  const ref = readSkillRef(text);
  if (ref === null) return absent(`\`${text}\` is no skill reference.`);
  const { name, plugin, version: pinned } = ref;
  if (plugin !== null) {
    return refused(`\`${text}\`: only agents of \`${plugin}\` may use it.`);
  }
  const named = versions.filter((v) => v.name === name);
  const global = named.filter((v) => v.scope === "global");
  const [skill] = global;
  if (!skill) {
    return named.some((v) => v.scope.startsWith("project:"))
      ? refused(`The skill \`${name}\` belongs to a project.`)
      : absent(`The store has no published skill \`${name}\`.`);
  }
  if (skill.status === "archived") {
    return refused(`The skill \`${name}\` is archived.`);
  }
  const wanted = pinned ?? skill.publishedVersion;
  const found = global.find((v) => v.version === wanted);
  if (!found) {
    return refused(`Version ${wanted} of \`${name}\` was never published.`);
  }
  const { skillId, version, description, contentHash } = found;
  return { skillId, name, version, description, contentHash };
}
