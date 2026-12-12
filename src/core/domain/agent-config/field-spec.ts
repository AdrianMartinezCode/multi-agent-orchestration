/** A frontmatter key a feature adds to `agent.md`. */
export type FieldSpec = {
  key: string;
  type: "string" | "boolean" | "number" | "string[]";
  /** The `AgentSpec` key its value goes in; absent when false or unset. */
  specKey: string;
};
