// The tags a skill may have. A fixed list, so a new tag needs a release
// (docs/plan/skill-store/epics.md, "Choices I made that you may change").

export const SKILL_TAGS = [
  "testing",
  "ui",
  "review",
  "evals",
  "ml",
  "planning",
  "research",
  "ops",
  "onboarding",
  "architecture",
  "writing",
] as const;

export type SkillTag = (typeof SKILL_TAGS)[number];
