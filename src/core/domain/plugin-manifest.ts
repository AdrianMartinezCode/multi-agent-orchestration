// What a plugin's `.agentbus/plugin.md` says (ADR 0154, decision 3). Pure: the
// adapter reads the file and splits the frontmatter, this checks the values.
import { AgentConfigError } from "./agent-config/errors.ts";
import type { PluginRoot } from "./plugin-root.ts";

/** Ids a plugin may not take: they are prefixes or schemes the system uses. */
export const RESERVED_PLUGIN_IDS = [
  "core",
  "agent",
  "team",
  "external",
  "shared",
  "plugin",
] as const;

export const PLUGIN_ID = /^[a-z0-9-]{1,32}$/;

export type PluginManifest = {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  /** Names the plugin offers; a missing list means every folder found. */
  readonly contributes: {
    agents?: string[];
    teams?: string[];
    workflows?: string[];
  };
  /** Rule assignments for every agent of the plugin; checked later against the catalogue. */
  readonly rules: unknown[];
  /** Allowed workspaces, relative to the repo; the repo itself by default. */
  readonly workspaces: string[];
};

/** A plugin whose manifest loaded, with the roots its definitions are read from. */
export type LoadedPlugin = {
  readonly manifest: PluginManifest;
  readonly root: PluginRoot;
  /** `<definitionsDir>/agents`: a plugin's layout is fixed, unlike core's `--agents`. */
  readonly agentsDir: string;
};

/** The plugins that loaded, and an error for each root that did not. */
export type PluginLoad = {
  plugins: LoadedPlugin[];
  errors: AgentConfigError[];
};

/** `data` is the frontmatter, `body` the text after it, `file` the path errors name. */
export function parsePluginManifest(
  data: unknown,
  body: string,
  file: string,
): PluginManifest {
  const fail = (field: string | null, problem: string): never => {
    throw new AgentConfigError(file, field, problem);
  };
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return fail(null, "frontmatter must be a YAML mapping");
  }
  const raw = data as Record<string, unknown>;

  const text = (field: string): string => {
    const v = raw[field];
    if (typeof v !== "string" || v.trim() === "") {
      return fail(field, "is required and must be a non-empty string");
    }
    return v.trim();
  };
  const list = (
    field: string,
    value: unknown,
    label = field,
  ): string[] | undefined => {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) {
      const what = label === field ? "" : `${label} `;
      return fail(field, `${what}must be a list of strings`);
    }
    return value as string[];
  };

  const id = text("id");
  if (!PLUGIN_ID.test(id)) {
    fail("id", "must be 1 to 32 characters of a-z, 0-9 and -");
  }
  if ((RESERVED_PLUGIN_IDS as readonly string[]).includes(id)) {
    fail("id", `'${id}' is reserved`);
  }
  const name = text("name");
  const version = text("version");

  const own = raw.description;
  const description =
    typeof own === "string" && own.trim() !== "" ? own.trim() : body.trim();
  if (description === "") {
    fail("description", "is required: set it in the frontmatter or the body");
  }

  const contributes: PluginManifest["contributes"] = {};
  if (raw.contributes !== undefined) {
    const c = raw.contributes;
    if (c === null || typeof c !== "object" || Array.isArray(c)) {
      fail("contributes", "must be a mapping of agents, teams, workflows");
    }
    for (const kind of ["agents", "teams", "workflows"] as const) {
      const names = list(
        "contributes",
        (c as Record<string, unknown>)[kind],
        kind,
      );
      if (names) contributes[kind] = names;
    }
  }

  const rules = raw.rules ?? [];
  if (!Array.isArray(rules)) fail("rules", "must be a list");

  return {
    id,
    name,
    version,
    description,
    contributes,
    rules: rules as unknown[],
    workspaces: list("workspaces", raw.workspaces) ?? ["."],
  };
}
