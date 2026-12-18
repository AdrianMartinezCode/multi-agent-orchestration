import type { PluginEntry, PluginIssue, Trust } from "../domain/plugin.ts";
import type { RuleName } from "../ports/source.ts";
import type { PluginsDeps } from "./deps.ts";
import { brokenReason } from "./roots.ts";

/** One plugin as `plugins list` shows it. */
export type PluginView = PluginEntry & {
  name: string | null;
  version: string | null;
  trust: Trust;
  /** Why it loads nothing, naming its path; null when intact. */
  broken: string | null;
  /** The ids of the agents that load. */
  agents: string[];
  /** What it brings besides agents, by full id: `audio.dev`, `audio.change`, `shared:audio.eq`. */
  teams: string[];
  workflows: string[];
  skills: string[];
  /** The rules plugin.md assigns to every one of its agents. */
  rules: RuleName[];
  /** The id its manifest declares, when that is not the one it was registered under. */
  manifestId: string | null;
  errors: PluginIssue[];
  /**
   * The ids of its code agents that do not run because the code is not trusted
   * (trust `none` or `stale`). Trust alone cannot say: a plugin of markdown
   * agents needs none. Their load errors stay in `errors`.
   */
  codeOff: string[];
};

/** The load errors `checkPluginAgent` raises for code that is not trusted (ADR 0154). */
const CODE_OFF = /^its code (is not trusted|changed since it was trusted)/;

/** The agent of a trust error: its file is `agents/<folder>/agent.md` or `agent.ts`. */
function codeOffIds(plugin: string, errors: PluginIssue[]): string[] {
  return errors
    .filter((e) => CODE_OFF.test(e.problem))
    .map((e) => `${plugin}.${e.file.split(/[/\\]/).at(-2)}`);
}

/** Every registered plugin with its trust, agents and load errors, read fresh. */
export function list(deps: PluginsDeps): PluginView[] {
  return deps.registry.read().map((entry) => {
    const broken = brokenReason(deps, entry);
    if (broken) {
      return {
        ...entry,
        name: null,
        version: null,
        trust: entry.trustedHash ? "stale" : "none",
        broken,
        agents: [],
        teams: [],
        workflows: [],
        skills: [],
        rules: [],
        manifestId: null,
        errors: [],
        codeOff: [],
      };
    }
    const found = deps.source.inspect(
      entry.path,
      deps.serverRoot,
      entry.trustedHash,
    );
    const errors = [...found.errors];
    if (found.manifest && found.manifest.id !== entry.id) {
      errors.push({
        file: `${entry.path}/.agentbus/plugin.md`,
        field: "id",
        problem: `is '${found.manifest.id}' but the plugin was registered as '${entry.id}': remove and add it again`,
      });
    }
    return {
      ...entry,
      name: found.manifest?.name ?? null,
      version: found.manifest?.version ?? null,
      trust: deps.source.trustOf(entry.path, entry.trustedHash),
      broken: null,
      agents: found.agents,
      teams: found.teams,
      workflows: found.workflows,
      skills: found.skills,
      rules: found.rules,
      manifestId:
        found.manifest && found.manifest.id !== entry.id
          ? found.manifest.id
          : null,
      errors,
      codeOff: codeOffIds(entry.id, errors),
    };
  });
}
