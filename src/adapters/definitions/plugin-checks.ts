// The load errors an outside plugin's agent can have (ADR 0154, "Load errors"):
// each names file and field and drops that agent only. The workspaces and the
// skills are checked where they are read; the rules: entries are E4's.
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import type { AgentConfig } from "../../core/domain/agent-config/config.ts";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
import type { PluginScope } from "../../core/domain/plugin-ids.ts";
import type { PluginRoot } from "../../core/domain/plugin-root.ts";
import { agentCode, plFiles, pluginCodeHash } from "./plugin-code.ts";

/** Keys a plugin agent may not set: they act on the whole server, not the plugin's repo. */
const SERVER_WIDE: readonly [string, (c: AgentConfig) => boolean][] = [
  ["manages_tasks", (c) => c.managesTasks],
  ["handles_feedback", (c) => Boolean(c.fields?.handlesFeedback)],
  ["claude_memory", (c) => c.fields?.claudeMemory !== undefined],
  ["manages_plugins", (c) => Boolean(c.fields?.managesPlugins)],
  ["judges_evals", (c) => Boolean(c.fields?.judgesEvals)],
  ["runs_evals", (c) => c.fields?.runsEvals !== undefined],
  ["labels_evals", (c) => Boolean(c.fields?.labelsEvals)],
];

/** Whether the plugin's code is trusted: no hash pinned, the pinned one, or one that no longer matches. */
export function trustOf(root: PluginRoot): "none" | "current" | "stale" {
  if (!root.trustedHash) return "none";
  return pluginCodeHash(root.definitionsDir) === root.trustedHash
    ? "current"
    : "stale";
}

/**
 * Throws the first load error of the plugin agent in `agentDir`. The code
 * errors (imports) come before the trust one: no trust makes them allowed.
 */
export function checkPluginAgent(
  agentDir: string,
  config: AgentConfig,
  root: PluginRoot,
  scope: PluginScope,
): void {
  const file = join(agentDir, "agent.md");
  const pl = plFiles(agentDir)[0];
  if (pl) {
    throw new AgentConfigError(
      pl,
      null,
      `a .pl file is not allowed in plugin '${scope.id}': its rules are declared in plugin.md, team.md and agent.md`,
    );
  }
  for (const [field, isSet] of SERVER_WIDE) {
    if (isSet(config)) {
      throw new AgentConfigError(
        file,
        field,
        `is not allowed in plugin '${scope.id}': it acts on the whole server`,
      );
    }
  }
  if (config.capabilities.some((c) => c.name === "devserver")) {
    throw new AgentConfigError(
      file,
      "capabilities",
      `devserver is not allowed in plugin '${scope.id}': its command is not pinned by the trust hash`,
    );
  }
  const code = agentCode(root.definitionsDir, basename(agentDir));
  const bad = code.problems[0];
  if (bad) throw new AgentConfigError(bad.file, "import", bad.problem);
  const hasCode =
    config.runner === "code" || existsSync(join(agentDir, "agent.ts"));
  if (!hasCode) return;
  const [at, field] =
    config.runner === "code"
      ? [file, "runner"]
      : [join(agentDir, "agent.ts"), null];
  const trust = trustOf(root);
  if (trust === "none") {
    throw new AgentConfigError(
      at,
      field,
      `its code is not trusted: run \`plugins trust ${scope.id}\` after reading it`,
    );
  }
  if (trust === "stale") {
    throw new AgentConfigError(
      at,
      field,
      `its code changed since it was trusted (stale hash): read it and run \`plugins trust ${scope.id}\` again`,
    );
  }
}
