// Skills an agent owns, in `agents/<agent>/skills/<name>/SKILL.md` (ADR 0076),
// in the Agent Skills format. Only their name and description are read here;
// Claude loads a skill's body when it uses the skill.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AgentConfigError, splitFrontmatter } from "./frontmatter.ts";
import type { SkillDef } from "./types.ts";

/** The agent's named skills in `dir`, in the order listed; throws `AgentConfigError` on a bad one. */
export function loadSkills(dir: string, names: string[]): SkillDef[] {
  return names.map((name) => {
    if (!/^[a-z0-9-]+$/.test(name)) {
      throw new AgentConfigError(
        join(dir, "agent.md"),
        "skills",
        `'${name}' must use lowercase letters, digits and hyphens`,
      );
    }
    const file = join(dir, "skills", name, "SKILL.md");
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      throw new AgentConfigError(
        join(dir, "agent.md"),
        "skills",
        `no file skills/${name}/SKILL.md`,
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
    return { name, description: raw.description.trim() };
  });
}

/**
 * A skill's name as Claude Code knows it: the agent's folder is loaded as a
 * local plugin named after the folder, so its skills are `<agent>:<skill>`.
 */
export const qualifiedSkill = (agentId: string, skill: string) =>
  `${agentId}:${skill}`;
