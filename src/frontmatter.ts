import { parse } from "yaml";
import type { AgentId } from "./types.ts";

/** The `agent.md` frontmatter keys iteration 1 uses. Other keys are allowed and ignored. */
export type AgentConfig = {
  name?: string;
  model?: string;
  canMessage: AgentId[];
};

export class AgentConfigError extends Error {
  constructor(
    readonly file: string,
    readonly field: string | null,
    problem: string,
  ) {
    super(`${file}: ${field ? `"${field}" ` : ""}${problem}`);
    this.name = "AgentConfigError";
  }
}

/** Splits `---\n<yaml>\n---\n<body>` into its parts. */
export function splitFrontmatter(
  text: string,
  file: string,
): { data: unknown; body: string } {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") {
    throw new AgentConfigError(
      file,
      null,
      "must start with a --- frontmatter block",
    );
  }
  const end = lines.findIndex((line, i) => i > 0 && line.trim() === "---");
  if (end === -1) {
    throw new AgentConfigError(
      file,
      null,
      "frontmatter block is not closed with ---",
    );
  }
  let data: unknown;
  try {
    data = parse(lines.slice(1, end).join("\n")) ?? {};
  } catch (err) {
    throw new AgentConfigError(
      file,
      null,
      `invalid YAML: ${(err as Error).message}`,
    );
  }
  return {
    data,
    body: lines
      .slice(end + 1)
      .join("\n")
      .trim(),
  };
}

/** Checks the frontmatter keys iteration 1 uses. */
export function parseAgentConfig(data: unknown, file: string): AgentConfig {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new AgentConfigError(
      file,
      null,
      "frontmatter must be a YAML mapping",
    );
  }
  const raw = data as Record<string, unknown>;
  const config: AgentConfig = { canMessage: [] };

  for (const field of ["name", "model"] as const) {
    const value = raw[field];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.trim() === "") {
      throw new AgentConfigError(file, field, "must be a non-empty string");
    }
    config[field] = value.trim();
  }

  const canMessage = raw.can_message;
  if (canMessage !== undefined && canMessage !== null) {
    if (
      !Array.isArray(canMessage) ||
      !canMessage.every((v) => typeof v === "string")
    ) {
      throw new AgentConfigError(
        file,
        "can_message",
        "must be a list of agent ids",
      );
    }
    config.canMessage = canMessage;
  }
  return config;
}
