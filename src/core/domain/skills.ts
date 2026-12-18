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
 * The folder name, and so Claude Code's plugin name, of a plugin's shared
 * skills: `shared.<plugin>`. Core's is `shared`; a plugin id has no dot and
 * is never `shared`, so the names cannot meet (ADR 0155).
 */
export const pluginSharedFolder = (plugin: string) => `shared.${plugin}`;

/**
 * A skill's name as Claude Code knows it: Claude names a local plugin after
 * its folder, so an own skill is `<agent>:<skill>` (a plugin agent's folder
 * is staged under its qualified id), core's shared skill is `shared:<skill>`
 * (ADR 0127), and a plugin's `shared:<plugin>.<skill>` is
 * `shared.<plugin>:<skill>` (ADR 0155).
 */
export function qualifiedSkill(agentId: string, skill: string): string {
  if (!skill.startsWith(SHARED_SKILL_PREFIX)) return `${agentId}:${skill}`;
  const ref = skill.slice(SHARED_SKILL_PREFIX.length);
  const dot = ref.indexOf(".");
  return dot < 0
    ? skill
    : `${pluginSharedFolder(ref.slice(0, dot))}:${ref.slice(dot + 1)}`;
}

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
