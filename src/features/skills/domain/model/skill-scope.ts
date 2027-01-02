// Where a skill belongs (docs/plan/skill-store/epics.md, "Version and files").

export type SkillScope = "global" | `plugin:${string}` | `project:${string}`;

const WELL_FORMED = /^(global|(plugin|project):\S(.*\S)?)$/;

/** Whether one name may not be in both scopes: global and a project's. */
export function scopesClash(a: string, b: string): boolean {
  const over = (one: string, other: string) =>
    one === "global" && other.startsWith("project:");
  return over(a, b) || over(b, a);
}

/** `global`, or a plugin or project id with no space around it. */
export function isSkillScope(text: string): text is SkillScope {
  return WELL_FORMED.test(text);
}
