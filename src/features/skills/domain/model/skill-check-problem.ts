// What a check of a skill is given and what it says.

export type SkillProblem = {
  /** `name`, `scope`, `description`, `skill`, or the path of a file. */
  readonly at: string;
  /** One sentence that an agent can act on. It never quotes a secret. */
  readonly problem: string;
  /** An error refuses the write; a warning is only shown. */
  readonly level: "error" | "warning";
};

export type CheckedFile = { readonly path: string; readonly text: string };

export type CheckedSkill = {
  readonly name: string;
  readonly scope: string;
  readonly files: readonly CheckedFile[];
  /** `SKILL.md`'s frontmatter as parsed, or why it could not be. */
  readonly frontmatter:
    | { readonly data: unknown }
    | { readonly problem: string };
};

/** A skill already stored. */
export type OtherSkill = {
  readonly name: string;
  readonly scope: string;
  readonly description: string;
  /** An archived one keeps its name, but no description is compared with it. */
  readonly status?: "active" | "archived";
};

export const problemAt = (at: string, problem: string): SkillProblem => ({
  at,
  problem,
  level: "error",
});

export const warningAt = (at: string, problem: string): SkillProblem => ({
  at,
  problem,
  level: "warning",
});
