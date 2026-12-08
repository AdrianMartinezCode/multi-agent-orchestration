import { parse } from "yaml";
import type {
  AgentId,
  AgentKind,
  ClaudeRunnerKind,
  Effort,
  Route,
} from "./types.ts";

const ROUTES: readonly Route[] = ["provider", "claude-code"];
export const RUNNERS: readonly ClaudeRunnerKind[] = ["cli", "sdk"];
export const KINDS: readonly AgentKind[] = ["static", "instantiated"];
export const EFFORTS: readonly Effort[] = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

/** The `agent.md` frontmatter keys in use. Other keys are allowed and ignored. */
export type AgentConfig = {
  name?: string;
  /** One line on what the agent does, shown to orchestrators (ADR 0066). */
  description?: string;
  model?: string;
  route: Route;
  workspace?: string;
  /** Folders a task may name as its workspace (ADR 0073). */
  workspaces: string[];
  canMessage: AgentId[];
  /** Callers that may hand this agent a task; `*` for anyone (ADR 0065). */
  acceptsTasksFrom: string[];
  bash: string[];
  web: boolean;
  subagents: boolean;
  /** Named subagents in `subagents/` (ADR 0069); implies `subagents`. */
  subagentNames: string[];
  /** The agent's own skills in `skills/` (ADR 0076). */
  skillNames: string[];
  kind: AgentKind;
  effort?: Effort;
  /** Labels a router's rules can match on (ADR 0062). */
  tags: string[];
  /** How a claude-code agent runs: `cli` (claude -p) or `sdk` (Agent SDK, ADR 0068). */
  runner?: ClaudeRunnerKind;
  /** Most one task for this agent may spend (ADR 0067). */
  maxBudgetUsd?: number;
  /** Most of its tasks working at once; more wait as submitted (ADR 0067). */
  maxConcurrentTasks?: number;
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

const isStringList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/** Checks the frontmatter keys in use. */
export function parseAgentConfig(data: unknown, file: string): AgentConfig {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new AgentConfigError(
      file,
      null,
      "frontmatter must be a YAML mapping",
    );
  }
  const raw = data as Record<string, unknown>;
  const config: AgentConfig = {
    route: "provider",
    canMessage: [],
    acceptsTasksFrom: [],
    workspaces: [],
    bash: [],
    web: false,
    subagents: false,
    subagentNames: [],
    skillNames: [],
    kind: "static",
    tags: [],
  };

  // A list is an inline fallback chain, stored as `a > b` (ADR 0062).
  if (Array.isArray(raw.model)) {
    if (!isStringList(raw.model) || raw.model.length === 0) {
      throw new AgentConfigError(
        file,
        "model",
        "must be a name or a list of names",
      );
    }
    config.model = raw.model.map((m) => m.trim()).join(" > ");
  }

  for (const field of ["name", "description", "model", "workspace"] as const) {
    if (field === "model" && config.model) continue;
    const value = raw[field];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.trim() === "") {
      throw new AgentConfigError(file, field, "must be a non-empty string");
    }
    config[field] = value.trim();
  }

  const route = raw.route;
  if (route !== undefined) {
    if (!ROUTES.includes(route as Route)) {
      throw new AgentConfigError(
        file,
        "route",
        `must be one of: ${ROUTES.join(", ")}`,
      );
    }
    config.route = route as Route;
  }

  const bash = raw.bash;
  if (bash !== undefined && bash !== null) {
    if (!isStringList(bash) || bash.some((b) => b.trim() === "")) {
      throw new AgentConfigError(
        file,
        "bash",
        "must be a list of command prefixes",
      );
    }
    config.bash = bash.map((b) => b.trim());
  }

  if (Array.isArray(raw.subagents)) {
    if (!isStringList(raw.subagents) || raw.subagents.length === 0) {
      throw new AgentConfigError(
        file,
        "subagents",
        "must be true, false or a list of subagent names",
      );
    }
    config.subagentNames = raw.subagents.map((n) => n.trim());
    config.subagents = true;
  }

  if (raw.skills !== undefined && raw.skills !== null) {
    if (!isStringList(raw.skills) || raw.skills.length === 0) {
      throw new AgentConfigError(
        file,
        "skills",
        "must be a list of skill names",
      );
    }
    config.skillNames = raw.skills.map((n) => n.trim());
  }

  for (const field of ["web", "subagents"] as const) {
    if (field === "subagents" && config.subagentNames.length > 0) continue;
    const value = raw[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== "boolean") {
      throw new AgentConfigError(file, field, "must be true or false");
    }
    config[field] = value;
  }

  const kind = raw.kind;
  if (kind !== undefined && kind !== null) {
    if (!KINDS.includes(kind as AgentKind)) {
      throw new AgentConfigError(
        file,
        "kind",
        `must be one of: ${KINDS.join(", ")}`,
      );
    }
    config.kind = kind as AgentKind;
  }

  const effort = raw.effort;
  if (effort !== undefined && effort !== null) {
    if (!EFFORTS.includes(effort as Effort)) {
      throw new AgentConfigError(
        file,
        "effort",
        `must be one of: ${EFFORTS.join(", ")}`,
      );
    }
    config.effort = effort as Effort;
  }

  const tags = raw.tags;
  if (tags !== undefined && tags !== null) {
    if (!isStringList(tags)) {
      throw new AgentConfigError(file, "tags", "must be a list of strings");
    }
    config.tags = tags.map((t) => t.trim()).filter((t) => t !== "");
  }

  const workspaces = raw.workspaces;
  if (workspaces !== undefined && workspaces !== null) {
    if (!isStringList(workspaces) || workspaces.some((w) => w.trim() === "")) {
      throw new AgentConfigError(
        file,
        "workspaces",
        "must be a list of folders",
      );
    }
    config.workspaces = workspaces.map((w) => w.trim());
  }

  const canMessage = raw.can_message;
  if (canMessage !== undefined && canMessage !== null) {
    if (!isStringList(canMessage)) {
      throw new AgentConfigError(
        file,
        "can_message",
        "must be a list of agent ids",
      );
    }
    config.canMessage = canMessage;
  }

  const runner = raw.runner;
  if (runner !== undefined && runner !== null) {
    if (!RUNNERS.includes(runner as ClaudeRunnerKind)) {
      throw new AgentConfigError(
        file,
        "runner",
        `must be one of: ${RUNNERS.join(", ")}`,
      );
    }
    config.runner = runner as ClaudeRunnerKind;
  }

  const budget = raw.max_budget_usd;
  if (budget !== undefined && budget !== null) {
    if (typeof budget !== "number" || !(budget > 0)) {
      throw new AgentConfigError(
        file,
        "max_budget_usd",
        "must be a number above 0",
      );
    }
    config.maxBudgetUsd = budget;
  }

  const concurrent = raw.max_concurrent_tasks;
  if (concurrent !== undefined && concurrent !== null) {
    if (!Number.isInteger(concurrent) || (concurrent as number) < 1) {
      throw new AgentConfigError(
        file,
        "max_concurrent_tasks",
        "must be a whole number of 1 or more",
      );
    }
    config.maxConcurrentTasks = concurrent as number;
  }

  const accepts = raw.accepts_tasks_from;
  if (accepts !== undefined && accepts !== null) {
    if (!isStringList(accepts) || accepts.some((a) => a.trim() === "")) {
      throw new AgentConfigError(
        file,
        "accepts_tasks_from",
        "must be a list of agent ids, external:<name>, human or *",
      );
    }
    config.acceptsTasksFrom = accepts.map((a) => a.trim());
  }
  return config;
}
