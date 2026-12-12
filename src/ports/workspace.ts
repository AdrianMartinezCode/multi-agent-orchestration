// The folder a task names for its Claude agent (ADR 0073): git decides which
// repo it belongs to, so core asks through this port. Whether the agent may work
// there is the gate's call.
import type { AgentSpec } from "../core/domain/types.ts";

export type Workspace = {
  /**
   * The workspace a new task for `target` gets: the named folder's repo top,
   * or none for the agent's default. An error when the folder is missing or
   * not in a repo, the agent does not work in folders, or it has no default
   * and none is named. A relative path is read from `root`.
   */
  taskWorkspace(
    root: string,
    target: AgentSpec,
    requested: string | undefined,
  ): { workspace?: string } | { error: string };
};
