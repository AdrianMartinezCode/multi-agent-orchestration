// Subagents an agent owns, in `agents/<agent>/subagents/<name>.md` (ADR 0069),
// in Claude Code's subagent format: they are read only by the Agent SDK.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
import { EFFORTS } from "../../core/domain/agent-config/fields.ts";
import type { Effort, SubagentDef } from "../../core/domain/types.ts";
import { splitFrontmatter } from "./frontmatter.ts";

/** One subagent file → its definition; throws `AgentConfigError` on a bad file. */
export function parseSubagent(
  text: string,
  file: string,
  name: string,
): SubagentDef {
  const { data, body } = splitFrontmatter(text, file);
  const raw = data as Record<string, unknown>;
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
      `must be '${name}', the file's name`,
    );
  }
  if (typeof raw.description !== "string" || raw.description.trim() === "") {
    throw new AgentConfigError(
      file,
      "description",
      "must be a non-empty string",
    );
  }
  const def: SubagentDef = {
    name,
    description: raw.description.trim(),
    prompt: body.trim(),
  };
  const { tools, model, maxTurns, effort, skills } = raw;
  if (skills !== undefined && skills !== null) {
    const list =
      typeof skills === "string"
        ? skills.split(",")
        : Array.isArray(skills) && skills.every((t) => typeof t === "string")
          ? (skills as string[])
          : null;
    if (!list) {
      throw new AgentConfigError(
        file,
        "skills",
        "must be a list or a comma-separated string",
      );
    }
    const names = list.map((t) => t.trim()).filter((t) => t !== "");
    if (names.length > 0) def.skills = names;
  }
  if (tools !== undefined && tools !== null) {
    const list =
      typeof tools === "string"
        ? tools.split(",")
        : Array.isArray(tools) && tools.every((t) => typeof t === "string")
          ? (tools as string[])
          : null;
    if (!list) {
      throw new AgentConfigError(
        file,
        "tools",
        "must be a list or a comma-separated string",
      );
    }
    def.tools = list.map((t) => t.trim()).filter((t) => t !== "");
  }
  if (model !== undefined && model !== null) {
    if (typeof model !== "string" || model.trim() === "") {
      throw new AgentConfigError(file, "model", "must be a non-empty string");
    }
    def.model = model.trim();
  }
  if (maxTurns !== undefined && maxTurns !== null) {
    if (!Number.isInteger(maxTurns) || (maxTurns as number) < 1) {
      throw new AgentConfigError(
        file,
        "maxTurns",
        "must be a whole number of 1 or more",
      );
    }
    def.maxTurns = maxTurns as number;
  }
  if (effort !== undefined && effort !== null) {
    if (!EFFORTS.includes(effort as Effort)) {
      throw new AgentConfigError(
        file,
        "effort",
        `must be one of: ${EFFORTS.join(", ")}`,
      );
    }
    def.effort = effort as Effort;
  }
  return def;
}

/** The named subagents of the agent in `dir`, in the order listed. */
export function loadSubagents(dir: string, names: string[]): SubagentDef[] {
  return names.map((name) => {
    if (!/^[\w-]+$/.test(name)) {
      throw new AgentConfigError(
        join(dir, "agent.md"),
        "subagents",
        `'${name}' is not a plain name`,
      );
    }
    const file = join(dir, "subagents", `${name}.md`);
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      throw new AgentConfigError(
        join(dir, "agent.md"),
        "subagents",
        `no file subagents/${name}.md`,
      );
    }
    return parseSubagent(text, file, name);
  });
}
