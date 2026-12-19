// A plugin agent that a core agent could do the work of (ADR 0163). Pure: the
// core agent ids come in as an argument. It only warns; it never refuses.

/** Usual names for the work of a core agent, so `dev` is read as `builder`. */
const ALIASES: Record<string, string> = {
  dev: "builder",
  developer: "builder",
  coder: "builder",
  implementer: "builder",
  review: "reviewer",
  "code-reviewer": "reviewer",
  explorer: "scout",
  mapper: "scout",
  tester: "verifier",
  qa: "verifier",
  spec: "architect",
  designer: "architect",
  research: "researcher",
};

/**
 * The core agent a plugin agent's bare name stands for: its own id, or the core
 * agent an alias names when that agent exists. Null when it overlaps nothing.
 */
export function overlapsCore(
  bareName: string,
  coreIds: string[],
): string | null {
  if (coreIds.includes(bareName)) return bareName;
  const alias = ALIASES[bareName];
  return alias !== undefined && coreIds.includes(alias) ? alias : null;
}

/** The warning a person reads, one sentence per plugin agent. */
export function overlapSentence(pluginAgent: string, coreId: string): string {
  return `plugin agent ${pluginAgent} could maybe do the same work as core agent ${coreId}`;
}
