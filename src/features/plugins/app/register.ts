import { isAbsolute, relative, resolve } from "node:path";
import { type PluginEntry, PluginError } from "../domain/plugin.ts";
import type { PluginsDeps } from "./deps.ts";

/**
 * The one use case behind `plugins add` and `register_plugin` (ADR 0154,
 * decision 5). Refuses a path that is not a git repo or lies outside the
 * human's home folder (no override), and a repo with no valid plugin.md. The
 * plugin is registered untrusted, and `workspaces` (default the repo) must lie
 * inside the repo.
 */
export function register(
  deps: PluginsDeps,
  req: { path: string; workspaces?: string[] },
): PluginEntry {
  const path = resolve(req.path);
  if (!deps.source.isGitRepo(path)) {
    throw new PluginError(
      "not_git_repo",
      `${path} is not a git repo: only a git repo can be registered`,
    );
  }
  if (!deps.source.insideHome(path)) {
    throw new PluginError(
      "outside_home",
      `${path} is outside the home folder: only a repo under ~ can be registered`,
    );
  }
  const manifest = deps.source.manifest(path);
  const workspaces = (req.workspaces?.length ? req.workspaces : ["."]).map(
    (w) => {
      const abs = resolve(path, w);
      const rel = relative(path, abs);
      if (rel.startsWith("..") || isAbsolute(rel)) {
        throw new PluginError(
          "bad_workspace",
          `workspace ${w} is outside the repo ${path}`,
        );
      }
      return abs;
    },
  );
  const entries = deps.registry.read();
  const same = entries.find((e) => e.id === manifest.id || e.path === path);
  if (same) {
    throw new PluginError(
      "duplicate_id",
      same.id === manifest.id
        ? `a plugin with id '${manifest.id}' is already registered from ${same.path}`
        : `${path} is already registered as '${same.id}': one plugin per repo`,
    );
  }
  const entry: PluginEntry = {
    id: manifest.id,
    path,
    enabled: true,
    trustedHash: "",
    workspaces,
    addedAt: new Date(deps.clock.now()).toISOString(),
  };
  deps.registry.write([...entries, entry]);
  return entry;
}
