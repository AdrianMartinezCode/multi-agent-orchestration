// Reads the event sources files: `config/events.json` (ADR 0038) and each
// agent's `agents/<id>/events.json` (ADR 0085). The rules are in the domain.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { qualify } from "../../core/domain/plugin-ids.ts";
import type { PluginRoots } from "../../core/domain/plugin-root.ts";
import {
  EVENT_NAME,
  parseSources,
  type Sources,
} from "../../core/domain/sources.ts";
import { trustOf } from "./plugin-checks.ts";
import { loadPlugins } from "./plugins.ts";

/** One events file into `sources`; with `agent`, its own file (ADR 0085). */
function readSources(
  path: string,
  env: NodeJS.ProcessEnv,
  sources: Sources,
  agent?: string,
): void {
  if (!existsSync(path)) return;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    sources.errors.push(`${path}: ${(err as Error).message}`);
    return;
  }
  parseSources(raw, path, env, sources, agent);
}

/** No file means no sources. Secrets come from `env`, never from the file. */
export function loadSources(
  path: string,
  env: NodeJS.ProcessEnv = process.env,
): Sources {
  const sources: Sources = { webhooks: new Map(), schedules: [], errors: [] };
  readSources(path, env, sources);
  return sources;
}

/**
 * Adds the `events.json` of every agent of each loaded plugin whose code is
 * trusted and current (ADR 0154): the file is pinned by the trust hash, since
 * an event wakes an agent unasked. An untrusted or stale plugin adds none.
 */
export function addPluginSources(
  sources: Sources,
  roots: PluginRoots,
  env: NodeJS.ProcessEnv = process.env,
): Sources {
  for (const p of loadPlugins(roots).plugins) {
    if (trustOf(p.root) !== "current") continue;
    addAgentSources(sources, p.agentsDir, env, p.manifest.id);
  }
  return sources;
}

/**
 * Adds every agent's `events.json` to `sources` (ADR 0085): entries have no
 * `to` (they wake that agent) and are named `<agent>.<name>`. Only folders
 * with an `agent.md` are read. A plugin's agent is `<plugin>.<folder>`.
 */
export function addAgentSources(
  sources: Sources,
  agentsDir: string,
  env: NodeJS.ProcessEnv = process.env,
  /** The plugin whose `agents/` this is: its agents are `<plugin>.<folder>` (ADR 0154). */
  plugin?: string,
): Sources {
  let ids: string[] = [];
  try {
    ids = readdirSync(agentsDir, { withFileTypes: true })
      .filter(
        (e) =>
          e.isDirectory() &&
          existsSync(join(agentsDir, e.name, "agent.md")) &&
          existsSync(join(agentsDir, e.name, "events.json")),
      )
      .map((e) => e.name)
      .sort();
  } catch {
    return sources;
  }
  for (const id of ids) {
    const path = join(agentsDir, id, "events.json");
    if (!EVENT_NAME.test(id)) {
      sources.errors.push(`${path}: agent id must be letters, digits, _ or -`);
      continue;
    }
    readSources(path, env, sources, qualify(plugin, id));
  }
  return sources;
}
