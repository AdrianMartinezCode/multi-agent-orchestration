/**
 * A frontmatter key a feature adds to `agent.md` (`Feature.frontmatter`) or to
 * `team.md` (`Feature.teamFrontmatter`).
 */
export type FieldSpec = {
  key: string;
  type: "string" | "boolean" | "number" | "string[]";
  /** The `AgentSpec` key (or `Team.fields` key) its value goes in; absent when false or unset. */
  specKey: string;
};
