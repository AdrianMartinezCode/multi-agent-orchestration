import type { TeamSource } from "../core/domain/address.ts";
import type { PluginLoad } from "../core/domain/plugin-manifest.ts";
import type { PluginRoot } from "../core/domain/plugin-root.ts";
import type { AgentId, AgentSpec } from "../core/domain/types.ts";
import type {
  WorkflowListing,
  WorkflowStep,
} from "../core/domain/workflows/listing.ts";
import type { Workflow } from "../core/domain/workflows/workflow.ts";

/**
 * What the project's definition files say, read fresh on every call so an edit
 * applies on the next turn: agents, teams and workflows (ADR 0082, 0096, 0108).
 * Shaped by what core calls. `adapters/definitions` reads the folders; a test
 * can use it on a fixture folder or a fake.
 */
export interface Definitions extends TeamSource {
  /** The `agents/` folder: the project root is its parent. */
  readonly agentsDir: string;
  /** The three roots of the plugin these definitions come from (ADR 0154). */
  readonly root: PluginRoot;
  /** The plugins whose manifest loaded, and an error per root that did not (ADR 0154). */
  plugins(): PluginLoad;
  /** True when `id` is a plain name with an `agent.md` in `agents/`. */
  hasAgent(id: AgentId): boolean;
  /** The spec of one agent, or null when it does not load. */
  spec(id: AgentId): AgentSpec | null;
  /**
   * Every agent spec that loads, sorted by id. With `workspace`, a plugin's
   * agents whose repo does not hold it are left out (ADR 0163).
   */
  specs(workspace?: string): AgentSpec[];
  /** Every workflow folder with its owner, counts and who attaches it. */
  workflows(): WorkflowListing;
  /** The workflow in `dir`; throws `AgentConfigError` when it fails to load. */
  workflow(dir: string): Workflow;
  /** The root files of the workflow in `dir` as steps; throws when it fails to load. */
  workflowSteps(dir: string): WorkflowStep[];
  /**
   * The workflow `path` (`dev-change/hotfix`) under the root folder `dir`, or
   * undefined; shared files resolve against `agentsDir`. Throws when it fails to load.
   */
  workflowAt(
    dir: string,
    path: string,
    agentsDir: string,
  ): Workflow | undefined;
  /** One file of `wf` as the agent reads it; throws on a path the router does not list. */
  workflowFile(wf: Workflow, file: string): string;
}
