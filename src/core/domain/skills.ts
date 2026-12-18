// How an agent's skills are named and where Claude Code finds them (ADR 0078,
// 0127). Pure; reading the SKILL.md files is adapters/definitions/skills.ts.
import { join } from "node:path";
import type { SkillDef } from "./agent-spec.ts";
import { pluginRootOfAgent } from "./plugin-root.ts";

/** The prefix of a shared skill's name in `skills:` (ADR 0127). */
export const SHARED_SKILL_PREFIX = "shared:";

/** The folder shared skills live in, loaded as plugin `shared`: `<root>/shared`. */
export const sharedSkillsPlugin = (agentDir: string) =>
  join(pluginRootOfAgent(agentDir).definitionsDir, "shared");

/**
 * A skill's name as Claude Code knows it: the agent's folder is loaded as a
 * local plugin named after the folder, so its skills are `<agent>:<skill>`;
 * a shared skill is already `shared:<skill>`, the plugin `shared/` (ADR 0127).
 */
export const qualifiedSkill = (agentId: string, skill: string) =>
  skill.startsWith(SHARED_SKILL_PREFIX) ? skill : `${agentId}:${skill}`;

/**
 * The plugin folders to load: the agent's own folder if it has an own skill,
 * then each `shared/` folder a shared skill is in (core's, and the plugin's for
 * a plugin agent that lists `shared:<plugin>.<name>`).
 */
export function skillPlugins(agentDir: string, skills: SkillDef[]): string[] {
  const shared = skills
    .filter((s) => s.shared)
    .map((s) => s.sharedDir ?? sharedSkillsPlugin(agentDir));
  return [
    ...(skills.some((s) => !s.shared) ? [agentDir] : []),
    ...new Set(shared),
  ];
}
