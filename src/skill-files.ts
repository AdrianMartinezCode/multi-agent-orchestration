// Skills an agent owns, in `agents/<agent>/skills/<name>/SKILL.md` (ADR 0078),
// and shared skills it lists as `shared:<name>`, in `shared/skills/<name>/SKILL.md`
// at the project root (ADR 0126), in the Agent Skills format. Only their name and description are read here;
// Claude loads a skill's body when it uses the skill.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AgentConfigError, splitFrontmatter } from "./frontmatter.ts";
import type { SkillDef } from "./types.ts";

/** The prefix of a shared skill's name in `skills:` (ADR 0126). */
const SHARED = "shared:";

/** The folder shared skills live in, loaded as plugin `shared`: `<root>/shared`. */
export const sharedSkillsPlugin = (agentDir: string) =>
  join(dirname(dirname(agentDir)), "shared");

/** The agent's named skills in `dir`, in the order listed; throws `AgentConfigError` on a bad one. */
export function loadSkills(dir: string, names: string[]): SkillDef[] {
  return names.map((listed) => {
    const shared = listed.startsWith(SHARED);
    const name = shared ? listed.slice(SHARED.length) : listed;
    if (!/^[a-z0-9-]+$/.test(name)) {
      throw new AgentConfigError(
        join(dir, "agent.md"),
        "skills",
        `'${listed}' must use lowercase letters, digits and hyphens, or shared:<name>`,
      );
    }
    const plugin = shared ? sharedSkillsPlugin(dir) : dir;
    const file = join(plugin, "skills", name, "SKILL.md");
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      throw new AgentConfigError(
        join(dir, "agent.md"),
        "skills",
        `no file ${shared ? "shared/" : ""}skills/${name}/SKILL.md`,
      );
    }
    const { data } = splitFrontmatter(text, file);
    const raw = data as Record<string, unknown> | null;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw new AgentConfigError(
        file,
        null,
        "frontmatter must be a YAML mapping",
      );
    }
    if (raw.name !== name) {
      throw new AgentConfigError(
        file,
        "name",
        `must be '${name}', the folder's name`,
      );
    }
    if (typeof raw.description !== "string" || raw.description.trim() === "") {
      throw new AgentConfigError(
        file,
        "description",
        "must be a non-empty string",
      );
    }
    return {
      name: listed,
      description: raw.description.trim(),
      ...(shared && { plugin }),
    };
  });
}

/**
 * A skill's name as Claude Code knows it: the agent's folder is loaded as a
 * local plugin named after the folder, so its skills are `<agent>:<skill>`;
 * a shared skill is already `shared:<skill>`, the plugin `shared/` (ADR 0126).
 */
export const qualifiedSkill = (agentId: string, skill: string) =>
  skill.startsWith(SHARED) ? skill : `${agentId}:${skill}`;

/** The bare name of a skill as listed (`shared:x` gives `x`). */
export const bareSkill = (skill: string) =>
  skill.startsWith(SHARED) ? skill.slice(SHARED.length) : skill;

/** The plugin folders to load: the agent's own folder if it has an own skill, then `shared/` if it has a shared one. */
export function skillPlugins(agentDir: string, skills: SkillDef[]): string[] {
  const own = skills.some((s) => !s.plugin) ? [agentDir] : [];
  return [...new Set([...own, ...skills.flatMap((s) => s.plugin ?? [])])];
}
