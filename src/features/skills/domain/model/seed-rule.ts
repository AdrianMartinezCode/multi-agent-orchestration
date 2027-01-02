// What a start does with one seed skill (docs/plan/skill-store/s1-store.md,
// "Seed"). The first row of that table that fits applies.

import type { Skill } from "./skill.ts";
import {
  isDraft,
  type SkillDecision,
  type SkillVersion,
} from "./skill-version.ts";

/**
 * `create`: add it, version 1 published. `nothing`. `mark`: only set the seed
 * hash. `publish`: a new published version. `draft`: a new version as a draft.
 * All but `nothing` set the seed hash.
 */
export type SeedStep = "create" | "nothing" | "mark" | "publish" | "draft";

export type StoredSeed = {
  readonly skill: Skill;
  readonly versions: readonly Pick<
    SkillVersion,
    "version" | "contentHash" | "by"
  >[];
  readonly decisions: readonly Pick<SkillDecision, "version">[];
};

/** `hash` is the content hash of the seed's files. */
export function seedStep(stored: StoredSeed | null, hash: string): SeedStep {
  if (!stored) return "create";
  const { skill, versions, decisions } = stored;
  if (skill.seedHash === hash) return "nothing";
  const published = versions.find((v) => v.version === skill.publishedVersion);
  if (published?.contentHash === hash) return "mark";
  // The hashes alone do not tell: `mark` gives `seedHash` to an exported edit.
  const untouched =
    skill.status === "active" &&
    !versions.some((v) => isDraft(v.version, decisions)) &&
    skill.publishedVersion === skill.latestVersion &&
    published?.by.kind === "seed" &&
    published.contentHash === skill.seedHash;
  return untouched ? "publish" : "draft";
}
