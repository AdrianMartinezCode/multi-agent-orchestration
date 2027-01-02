/**
 * A frontmatter key a feature adds to `agent.md` (`Feature.frontmatter`) or to
 * `team.md` (`Feature.teamFrontmatter`).
 */
export type FieldSpec = {
  key: string;
  type: "string" | "boolean" | "number" | "string[]";
  /** The `AgentSpec` key (or `Team.fields` key) its value goes in; on `AgentSpec`, absent when false or unset. */
  specKey: string;
  /** A boolean that is true when left out: `AgentSpec` keeps its `false`. */
  trueWhenUnset?: boolean;
  /** Acts on the whole server, not a plugin's repo: a plugin agent may not set it. */
  coreOnly?: boolean;
};
