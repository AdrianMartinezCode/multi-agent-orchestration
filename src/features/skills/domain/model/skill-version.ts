// One version of a skill, which never changes, and the decisions about it
// (docs/plan/skill-store/epics.md, "Contracts between epics").

export type SkillFile = { readonly path: string; readonly text: string };

export type SkillAuthor = {
  readonly kind: "seed" | "human" | "agent" | "external" | "plugin";
  readonly id: string;
  readonly task: string | null;
};

export type SkillVersion = {
  readonly skillId: string;
  /** 1, 2, 3 … */
  readonly version: number;
  /** Read from SKILL.md, never given apart. */
  readonly description: string;
  /** Sorted by path; SKILL.md is one of them. */
  readonly files: readonly SkillFile[];
  readonly contentHash: string;
  readonly basedOn: number | null;
  readonly by: SkillAuthor;
  readonly why: string;
  readonly tainted: boolean;
  readonly at: string;
};

/** Decisions are only ever added. */
export type SkillDecision = {
  readonly skillId: string;
  readonly seq: number;
  readonly version: number;
  readonly kind: "published" | "rejected";
  readonly by: SkillAuthor;
  readonly at: string;
};

/** A draft is a version with no decision. `decisions` are the skill's. */
export function isDraft(
  version: number,
  decisions: readonly Pick<SkillDecision, "version">[],
): boolean {
  return !decisions.some((d) => d.version === version);
}
