import { parse } from "yaml";
import type { CapabilityUse } from "./capabilities/types.ts";
import { commonFields } from "./core/domain/agent-config/fields.ts";
import {
  type Fail,
  kindsReading,
  RUNNER_KINDS,
  resolveRunner,
} from "./core/domain/agent-config/runners.ts";
import type {
  AgentId,
  AgentKind,
  Effort,
  RunnerName,
} from "./core/domain/types.ts";
import { registry } from "./features/registry.ts";

export { EFFORTS, KINDS } from "./core/domain/agent-config/fields.ts";

/** The `agent.md` frontmatter keys in use (fields in `agent-config/`). Keys no runner kind reads are ignored. */
export type AgentConfig = {
  name?: string;
  /** One line on what the agent does, shown to orchestrators (ADR 0066). */
  description?: string;
  model?: string;
  /** The runner kind (ADR 0081). */
  runner: RunnerName;
  workspace?: string;
  /** Folders a task may name as its workspace (ADR 0073). */
  workspaces: string[];
  canMessage: AgentId[];
  /** Callers that may hand this agent a task; `*` for anyone (ADR 0065). */
  acceptsTasksFrom: string[];
  bash: string[];
  web: boolean;
  /** May read and cancel any task (ADR 0090). */
  managesTasks: boolean;
  /** Values of the frontmatter keys features add, by key (ADR 0128); unset until one does. */
  fields?: Record<string, unknown>;
  subagents: boolean;
  /** Named subagents in `subagents/` (ADR 0069); implies `subagents`. */
  subagentNames: string[];
  /** The agent's own skills in `skills/` (ADR 0078). */
  skillNames: string[];
  /** Workflows it may read (ADR 0108). */
  workflowNames: string[];
  kind: AgentKind;
  effort?: Effort;
  /** Labels a router's rules can match on (ADR 0062). */
  tags: string[];
  /** Most one task for this agent may spend (ADR 0067). */
  maxBudgetUsd?: number;
  /** Most of its tasks working at once; more wait as submitted (ADR 0067). */
  maxConcurrentTasks?: number;
  /** Capabilities with their options (ADR 0100). */
  capabilities: CapabilityUse[];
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

/**
 * Reads the keys in use: the runner kind first, then the common fields and
 * that kind's fields. A key only another kind reads is an error (ADR 0081).
 */
export function parseAgentConfig(data: unknown, file: string): AgentConfig {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new AgentConfigError(
      file,
      null,
      "frontmatter must be a YAML mapping",
    );
  }
  const raw = data as Record<string, unknown>;
  const fail = failIn(file);
  const kind = resolveRunner(raw, fail);
  const config: AgentConfig = {
    runner: kind.name,
    canMessage: [],
    acceptsTasksFrom: [],
    workspaces: [],
    bash: [],
    web: false,
    managesTasks: false,
    subagents: false,
    subagentNames: [],
    skillNames: [],
    workflowNames: [],
    kind: "static",
    tags: [],
    capabilities: [],
  };
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || value === null) continue;
    const readers = kindsReading(key);
    if (readers.length > 0 && !readers.includes(kind.name)) {
      fail(key, `is read by runner ${readers.join(", ")}, not ${kind.name}`);
    }
  }
  const features = [...registry.fields.values()];
  for (const field of [...commonFields(features), ...kind.fields]) {
    const value = raw[field.key];
    if (value === undefined) continue;
    field.read(value, config, (problem) => fail(field.key, problem));
  }
  return config;
}

/** The runner kind's checks across fields; run after the model override. */
export function checkAgentConfig(config: AgentConfig, file: string): void {
  RUNNER_KINDS[config.runner].check(config, failIn(file));
}

const failIn =
  (file: string): Fail =>
  (field, problem) => {
    throw new AgentConfigError(file, field, problem);
  };
