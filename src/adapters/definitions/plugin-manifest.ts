// Reads `<definitionsDir>/plugin.md` (ADR 0154, decision 3); the checks are in
// core/domain/plugin-manifest.ts.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
import {
  type PluginManifest,
  parsePluginManifest,
} from "../../core/domain/plugin-manifest.ts";
import { splitFrontmatter } from "./frontmatter.ts";

/** The manifest of the plugin whose `.agentbus/` folder is `definitionsDir`; throws `AgentConfigError`. */
export function readPluginManifest(definitionsDir: string): PluginManifest {
  const file = join(definitionsDir, "plugin.md");
  if (!existsSync(file)) throw new AgentConfigError(file, null, "not found");
  const { data, body } = splitFrontmatter(readFileSync(file, "utf8"), file);
  return parsePluginManifest(data, body, file);
}
