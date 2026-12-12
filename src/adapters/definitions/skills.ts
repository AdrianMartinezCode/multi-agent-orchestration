// Skills an agent owns, in `agents/<agent>/skills/<name>/SKILL.md` (ADR 0078),
// and shared skills it lists as `shared:<name>`, in `shared/skills/<name>/SKILL.md`
// at the project root (ADR 0127), in the Agent Skills format. Only their name and description are read here;
// Claude loads a skill's body when it uses the skill.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
import {
  SHARED_SKILL_PREFIX as SHARED,
  sharedSkillsPlugin,
} from "../../core/domain/skills.ts";
import type { SkillDef } from "../../core/domain/types.ts";
import { splitFrontmatter } from "./frontmatter.ts";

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
      ...(shared && { shared: true as const }),
    };
  });
}
