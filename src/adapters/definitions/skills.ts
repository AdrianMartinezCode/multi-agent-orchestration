// Skills an agent owns, in `agents/<agent>/skills/<name>/SKILL.md` (ADR 0078),
// and shared skills it lists as `shared:<name>`, in `shared/skills/<name>/SKILL.md`
// at the project root (ADR 0127), in the Agent Skills format. Only their name and description are read here;
// Claude loads a skill's body when it uses the skill.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
import type { PluginScope } from "../../core/domain/plugin-ids.ts";
import { corePluginRoot } from "../../core/domain/plugin-root.ts";
import {
  SHARED_SKILL_PREFIX as SHARED,
  sharedSkillsPlugin,
} from "../../core/domain/skills.ts";
import type { SkillDef } from "../../core/domain/types.ts";
import { splitFrontmatter } from "./frontmatter.ts";

/**
 * The agent's named skills in `dir`, in the order listed; throws `AgentConfigError` on a bad one.
 * `shared:<name>` is core's, whoever lists it; `shared:<plugin>.<name>` is the
 * agent's own plugin's (`scope`), and nothing else (ADR 0154).
 */
export function loadSkills(
  dir: string,
  names: string[],
  scope?: PluginScope,
): SkillDef[] {
  return names.map((listed) => {
    const shared = listed.startsWith(SHARED);
    const ref = shared ? listed.slice(SHARED.length) : listed;
    const dot = shared ? ref.indexOf(".") : -1;
    const owner = dot < 0 ? undefined : ref.slice(0, dot);
    const name = dot < 0 ? ref : ref.slice(dot + 1);
    if (!/^[a-z0-9-]+$/.test(name) || owner === "") {
      throw new AgentConfigError(
        join(dir, "agent.md"),
        "skills",
        `'${listed}' must use lowercase letters, digits and hyphens, or shared:<name>, or shared:<plugin>.<name>`,
      );
    }
    if (owner !== undefined && owner !== scope?.id) {
      throw new AgentConfigError(
        join(dir, "agent.md"),
        "skills",
        `'${listed}' is not one of this agent's shared skills: only the plugin's own are shared:<plugin>.<name>`,
      );
    }
    // The plugin's shared folder, or core's: a plugin agent's `shared:<name>` is core's.
    const sharedDir = !shared
      ? undefined
      : owner !== undefined
        ? sharedSkillsPlugin(dir)
        : scope
          ? join(corePluginRoot(scope.coreAgentsDir).definitionsDir, "shared")
          : sharedSkillsPlugin(dir);
    const plugin = sharedDir ?? dir;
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
      ...(sharedDir && scope && { sharedDir }),
    };
  });
}
