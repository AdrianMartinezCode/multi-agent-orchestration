// What the plugin registry holds and how a use case refuses (ADR 0154, decisions
// 5 and 6). Pure: the registry file and the repos on disk are the adapters'.

/** One line of `data/plugins.json`: a repo this server loads a plugin from. */
export type PluginEntry = {
  /** The manifest's id when it was registered; unique. */
  id: string;
  /** The repo's folder, absolute. */
  path: string;
  enabled: boolean;
  /** The hash of the plugin's code the human trusted; "" while untrusted. */
  trustedHash: string;
  /** Allowed workspaces, absolute; the repo itself by default. */
  workspaces: string[];
  addedAt: string;
};

/** Whether the plugin's code is trusted: none pinned, the pinned one, or one that no longer matches. */
export type Trust = "none" | "current" | "stale";

/** A load error as `plugins list` and `plugins validate` show it: file, field, problem. */
export type PluginIssue = {
  file: string;
  field: string | null;
  problem: string;
  /** Set on a warning, so a reader can tell which kind it is. */
  code?: "overlaps_core";
};

export type PluginErrorCode =
  | "not_git_repo"
  | "outside_home"
  | "no_manifest"
  | "bad_manifest"
  | "duplicate_id"
  | "bad_workspace"
  | "unknown_plugin"
  | "broken"
  | "open_tasks";

/** A use case that refuses; `code` says why, the message says it for a person. */
export class PluginError extends Error {
  override name = "PluginError";
  constructor(
    readonly code: PluginErrorCode,
    message: string,
    /** The open tasks that stop `unregister`. */
    readonly tasks: string[] = [],
  ) {
    super(message);
  }
}

/** The folder a repo's plugin lives in. */
export const definitionsDirOf = (repo: string): string =>
  `${repo.replace(/\/+$/, "")}/.agentbus`;
