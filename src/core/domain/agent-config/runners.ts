// Runner kinds (ADR 0081): which runner runs an agent's turns, the route
// it belongs to (the `route/2` gate fact), the frontmatter fields only it
// reads, and its checks across fields.

import type { Route, RunnerName } from "../types.ts";
import type { AgentConfig } from "./config.ts";
import {
  CAPABILITIES,
  CLAUDE_FIELDS,
  EFFORT,
  type Field,
  FOLDER_FIELDS,
  SKILLS,
  TAGS,
} from "./fields.ts";

/** Stops parsing with a problem for `field`. */
export type Fail = (field: string | null, problem: string) => never;

export type RunnerKind = {
  name: RunnerName;
  route: Route;
  /** Fields this kind reads besides the common ones. */
  fields: readonly Field[];
  /** Checks across fields, after the model override is applied. */
  check(config: AgentConfig, fail: Fail): void;
};

function claudeCheck(config: AgentConfig, fail: Fail): void {
  if (config.model?.includes(">")) {
    fail(
      "model",
      `must be one Claude model for runner ${config.runner} (chains are for native agents)`,
    );
  }
  requireFolder(config, fail);
}

function requireFolder(config: AgentConfig, fail: Fail): void {
  if (!config.workspace && config.workspaces.length === 0) {
    fail("workspace", `or workspaces is required for runner ${config.runner}`);
  }
}

/** Whether agents on `route` work in a git folder: a worktree and a task workspace. */
export const worksInFolder = (route: Route): boolean =>
  route === "claude-code" || route === "antigravity";

export const RUNNER_KINDS: Record<RunnerName, RunnerKind> = {
  native: {
    name: "native",
    route: "provider",
    fields: [TAGS, CAPABILITIES],
    check(config, fail) {
      if (!config.model) fail("model", "is required");
    },
  },
  "claude-cli": {
    name: "claude-cli",
    route: "claude-code",
    fields: [...CLAUDE_FIELDS, CAPABILITIES],
    check(config, fail) {
      claudeCheck(config, fail);
      if (config.subagentNames.length > 0) {
        fail("subagents", "named subagents need runner: claude-sdk");
      }
    },
  },
  "claude-sdk": {
    name: "claude-sdk",
    route: "claude-code",
    fields: [...CLAUDE_FIELDS, SKILLS, CAPABILITIES],
    check: claudeCheck,
  },
  // Google's agy CLI (docs/plan/antigravity-cli/spec.md).
  "antigravity-cli": {
    name: "antigravity-cli",
    route: "antigravity",
    fields: [...FOLDER_FIELDS, EFFORT],
    check(config, fail) {
      if (!config.model) fail("model", "is required");
      if (config.model?.includes(">")) {
        fail(
          "model",
          `must be one model for runner ${config.runner} (chains are for native agents)`,
        );
      }
      if (config.maxBudgetUsd !== undefined) {
        fail(
          "max_budget_usd",
          `cannot be set for runner ${config.runner}: agy reports no cost`,
        );
      }
      requireFolder(config, fail);
    },
  },
  // The agent's own run(turn) in agent.ts (ADR 0084); no model needed.
  code: {
    name: "code",
    route: "code",
    fields: [],
    check() {},
  },
};

export const RUNNER_NAMES = Object.keys(RUNNER_KINDS) as RunnerName[];
/** Routes the older `route:` key may name; the others are reached by `runner:` only. */
const ROUTES: readonly Route[] = ["provider", "claude-code"];

const isRunnerName = (v: unknown): v is RunnerName =>
  RUNNER_NAMES.includes(v as RunnerName);

/**
 * The runner kind from `runner:`, or from the older `route:` plus
 * `runner: cli | sdk` (ADR 0068). Default `native`.
 */
export function resolveRunner(
  raw: Record<string, unknown>,
  fail: Fail,
): RunnerKind {
  const route = raw.route ?? undefined;
  const runner = raw.runner ?? undefined;
  if (route !== undefined && !ROUTES.includes(route as Route)) {
    fail("route", `must be one of: ${ROUTES.join(", ")}`);
  }
  if (isRunnerName(runner)) {
    const kind = RUNNER_KINDS[runner];
    if (route !== undefined && route !== kind.route) {
      fail("route", `is ${kind.route} for runner ${runner}; leave it out`);
    }
    return kind;
  }
  if (runner === "cli" || runner === "sdk") {
    if (route !== "claude-code") {
      fail("runner", `must be one of: ${RUNNER_NAMES.join(", ")}`);
    }
    return RUNNER_KINDS[`claude-${runner}`];
  }
  if (runner !== undefined) {
    fail("runner", `must be one of: ${RUNNER_NAMES.join(", ")}`);
  }
  return RUNNER_KINDS[route === "claude-code" ? "claude-cli" : "native"];
}

/** The kinds that read `key`, for keys some kind reads. */
export function kindsReading(key: string): RunnerName[] {
  return RUNNER_NAMES.filter((name) =>
    RUNNER_KINDS[name].fields.some((f) => f.key === key),
  );
}
