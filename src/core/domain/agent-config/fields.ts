// The `agent.md` frontmatter fields, declared once (ADR 0081). Each field
// reads its key into an `AgentConfig`; runner kinds (runners.ts) say which
// fields they read beyond the common ones.

import { qualified } from "../plugin-ids.ts";
import type { AgentKind, CapabilityUse, Effort } from "../types.ts";
import type { AgentConfig } from "./config.ts";
import type { FieldSpec } from "./field-spec.ts";

export const KINDS: readonly AgentKind[] = ["static", "instantiated"];
export const EFFORTS: readonly Effort[] = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

/** Stops parsing with a problem for the field being read. */
export type Problem = (problem: string) => never;

/**
 * Checks `capabilities:` and reads each one's options. The capabilities live
 * in an adapter (`adapters/capabilities/registry.ts`), so the caller passes
 * the parser in.
 */
export type ParseCapabilities = (
  value: unknown,
  fail: Problem,
) => CapabilityUse[];

/** What a field may need from outside the domain. */
export type FieldEnv = { parseCapabilities: ParseCapabilities };

/** One frontmatter key. `read` gets every value but `undefined`. */
export type Field = {
  key: string;
  read(value: unknown, config: AgentConfig, fail: Problem, env: FieldEnv): void;
};

export const isStringList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

const trimmed = (items: string[]) => items.map((x) => x.trim());

/** A non-empty string; `null` is an error, like an empty one. */
const text = (
  key: string,
  prop: "name" | "description" | "workspace",
): Field => ({
  key,
  read(value, config, fail) {
    if (typeof value !== "string" || value.trim() === "") {
      return fail("must be a non-empty string");
    }
    config[prop] = value.trim();
  },
});

/** A list of strings; `null` leaves the default. */
const list = (
  key: string,
  problem: string,
  set: (config: AgentConfig, items: string[]) => void,
  opts: { noBlank?: boolean; nonEmpty?: boolean } = {},
): Field => ({
  key,
  read(value, config, fail) {
    if (value === null) return;
    if (
      !isStringList(value) ||
      (opts.noBlank && value.some((x) => x.trim() === "")) ||
      (opts.nonEmpty && value.length === 0)
    ) {
      return fail(problem);
    }
    set(config, value);
  },
});

/** One of `values`; `null` leaves the default. */
const oneOf = <T extends string>(
  key: string,
  values: readonly T[],
  set: (config: AgentConfig, value: T) => void,
): Field => ({
  key,
  read(value, config, fail) {
    if (value === null) return;
    if (!values.includes(value as T)) {
      return fail(`must be one of: ${values.join(", ")}`);
    }
    set(config, value as T);
  },
});

// A list is an inline fallback chain, stored as `a > b` (ADR 0062).
const model: Field = {
  key: "model",
  read(value, config, fail) {
    if (Array.isArray(value)) {
      if (!isStringList(value) || value.length === 0) {
        return fail("must be a name or a list of names");
      }
      config.model = trimmed(value).join(" > ");
      return;
    }
    if (typeof value !== "string" || value.trim() === "") {
      return fail("must be a non-empty string");
    }
    config.model = value.trim();
  },
};

const maxBudgetUsd: Field = {
  key: "max_budget_usd",
  read(value, config, fail) {
    if (value === null) return;
    if (typeof value !== "number" || !(value > 0)) {
      return fail("must be a number above 0");
    }
    config.maxBudgetUsd = value;
  },
};

const maxConcurrentTasks: Field = {
  key: "max_concurrent_tasks",
  read(value, config, fail) {
    if (value === null) return;
    if (!Number.isInteger(value) || (value as number) < 1) {
      return fail("must be a whole number of 1 or more");
    }
    config.maxConcurrentTasks = value as number;
  },
};

const managesTasks: Field = {
  key: "manages_tasks",
  read(value, config, fail) {
    if (value === null) return;
    if (typeof value !== "boolean") return fail("must be true or false");
    config.managesTasks = value;
  },
};

const worktree: Field = {
  key: "worktree",
  read(value, config, fail) {
    if (value === null) return;
    if (typeof value !== "boolean") return fail("must be true or false");
    config.worktree = value;
  },
};

const FIELD_PROBLEMS: Record<FieldSpec["type"], string> = {
  boolean: "must be true or false",
  string: "must be a non-empty string",
  number: "must be a number",
  "string[]": "must be a list of strings",
};

const FIELD_CHECKS: Record<FieldSpec["type"], (v: unknown) => boolean> = {
  boolean: (v) => typeof v === "boolean",
  string: (v) => typeof v === "string" && v.trim() !== "",
  number: (v) => typeof v === "number" && Number.isFinite(v),
  "string[]": isStringList,
};

/** What is wrong with `value` for a feature's key, or null when it fits the type. */
export const fieldProblem = (spec: FieldSpec, value: unknown): string | null =>
  FIELD_CHECKS[spec.type](value) ? null : FIELD_PROBLEMS[spec.type];

/** A key a feature adds (ADR 0128); `null` leaves it unset. */
const featureField = (spec: FieldSpec): Field => ({
  key: spec.key,
  read(value, config, fail) {
    if (value === null) return;
    const problem = fieldProblem(spec, value);
    if (problem !== null) return fail(problem);
    config.fields = { ...config.fields, [spec.specKey]: value };
  },
});

/** Workflows the agent may read, by folder name or `<plugin>.<name>` (ADR 0108, 0154). */
const WORKFLOW_NAME = qualified("[a-z0-9-]+");
const workflows: Field = {
  key: "workflows",
  read(value, config, fail) {
    if (value === null) return;
    if (!isStringList(value)) return fail("must be a list of workflow names");
    const names = trimmed(value);
    const bad = names.find((n) => !WORKFLOW_NAME.test(n));
    if (bad !== undefined) {
      return fail(`"${bad}" must be lowercase letters, digits or -`);
    }
    config.workflowNames = names;
  },
};

/** Fields every runner kind reads, with the features' keys (ADR 0128). */
export const commonFields = (features: FieldSpec[]): readonly Field[] => [
  text("name", "name"),
  text("description", "description"),
  model,
  oneOf("kind", KINDS, (c, v) => {
    c.kind = v;
  }),
  list("can_message", "must be a list of agent ids", (c, v) => {
    c.canMessage = v;
  }),
  list(
    "accepts_tasks_from",
    "must be a list of agent ids, external:<name>, human or *",
    (c, v) => {
      c.acceptsTasksFrom = trimmed(v);
    },
    { noBlank: true },
  ),
  maxBudgetUsd,
  maxConcurrentTasks,
  managesTasks,
  worktree,
  ...features.map(featureField),
  workflows,
];

/** Labels a router's rules can match on (ADR 0062). */
export const TAGS: Field = list("tags", "must be a list of strings", (c, v) => {
  c.tags = trimmed(v).filter((t) => t !== "");
});

/** `true`, `false`, or the agent's own subagents (ADR 0048, 0069). */
const subagents: Field = {
  key: "subagents",
  read(value, config, fail) {
    if (value === null) return;
    if (Array.isArray(value)) {
      if (!isStringList(value) || value.length === 0) {
        return fail("must be true, false or a list of subagent names");
      }
      config.subagentNames = trimmed(value);
      config.subagents = true;
      return;
    }
    if (typeof value !== "boolean") return fail("must be true or false");
    config.subagents = value;
  },
};

/** Models tried in order when `model` is overloaded or unavailable (ADR 0178). */
const fallbackModel: Field = {
  key: "fallback_model",
  read(value, config, fail) {
    if (value === null) return;
    const names = typeof value === "string" ? [value] : value;
    // Claude Code takes them as one comma-separated string.
    if (
      !isStringList(names) ||
      names.length === 0 ||
      names.some((n) => n.trim() === "" || n.includes(","))
    ) {
      return fail("must be a model name or a list of model names");
    }
    config.fallbackModels = trimmed(names);
  },
};

/** Fields every runner that works in a folder through the gate reads. */
export const FOLDER_FIELDS: readonly Field[] = [
  text("workspace", "workspace"),
  list(
    "workspaces",
    "must be a list of folders",
    (c, v) => {
      c.workspaces = trimmed(v);
    },
    { noBlank: true },
  ),
  list(
    "bash",
    "must be a list of command prefixes",
    (c, v) => {
      c.bash = trimmed(v);
    },
    { noBlank: true },
  ),
  {
    key: "web",
    read(value, config, fail) {
      if (value === null) return;
      if (typeof value !== "boolean") return fail("must be true or false");
      config.web = value;
    },
  },
];

export const EFFORT: Field = oneOf("effort", EFFORTS, (c, v) => {
  c.effort = v;
});

/** Fields both Claude runner kinds read. */
export const CLAUDE_FIELDS: readonly Field[] = [
  ...FOLDER_FIELDS,
  subagents,
  EFFORT,
  fallbackModel,
];

/** The agent's own skills in `skills/` (ADR 0078). */
export const SKILLS: Field = list(
  "skills",
  "must be a list of skill names",
  (c, v) => {
    c.skillNames = trimmed(v);
  },
  { nonEmpty: true },
);

/** Capabilities from `src/adapters/capabilities/` with their options (ADR 0100). */
export const CAPABILITIES: Field = {
  key: "capabilities",
  read(value, config, fail, env) {
    if (value === null) return;
    config.capabilities = env.parseCapabilities(value, fail);
  },
};
