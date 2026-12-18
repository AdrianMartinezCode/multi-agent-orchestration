// What a use case asks of a repo on disk (ADR 0154): its git state, its folder
// of the human's home, its manifest and the code the trust hash pins.
import type { PluginIssue, Trust } from "../domain/plugin.ts";
import type { TemplateFile } from "../domain/scaffold.ts";

/** What the plugin's manifest says, as the registry needs it. */
export type ManifestInfo = { id: string; name: string; version: string };

/** What a plugin's folder loads as: its agents and every load error. */
export type Inspection = {
  manifest: ManifestInfo | null;
  agents: string[];
  errors: PluginIssue[];
};

export interface PluginSource {
  exists(path: string): boolean;
  isGitRepo(repo: string): boolean;
  /** Whether `path` lies inside the human's home folder (symlinks resolved). */
  insideHome(path: string): boolean;
  /** The manifest of the plugin in `<repo>/.agentbus`; throws a `PluginError` when it is missing or does not parse. */
  manifest(repo: string): ManifestInfo;
  /** The code the trust hash pins and its hash. */
  pinned(repo: string): { files: string[]; hash: string };
  trustOf(repo: string, trustedHash: string): Trust;
  /** Loads the plugin in `<repo>/.agentbus` for what is wrong with it; registers nothing. */
  inspect(repo: string, serverRoot: string, trustedHash: string): Inspection;
  /** The files of `templates/plugin/.agentbus/`, the starting point of `scaffold`. */
  template(): TemplateFile[];
  /** `rules/lib/catalogue.json`: the rules a plugin may assign, by name. */
  catalogue(): Record<string, unknown>;
}
