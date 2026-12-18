// Reads the workflow folders (ADR 0108): `WORKFLOW.md`, the `.md` files below it
// and the sub-workflows, fresh on every call. The checks are in
// core/domain/workflows/.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
import {
  type AgentNames,
  folderName,
  type PluginScope,
  qualify,
} from "../../core/domain/plugin-ids.ts";
import { corePluginRoot } from "../../core/domain/plugin-root.ts";
import type {
  AgentId,
  TeamId,
  TeamRole,
  WorkflowDef,
} from "../../core/domain/types.ts";
import {
  stepsOf,
  type WorkflowStep,
} from "../../core/domain/workflows/listing.ts";
import {
  resolveWorkflow as resolveIn,
  type WorkflowOwner,
} from "../../core/domain/workflows/resolve.ts";
import {
  cutFileBody,
  workflowBlock,
  workflowFileEntry,
} from "../../core/domain/workflows/router.ts";
import {
  buildWorkflow,
  findSub,
  MAX_DEPTH,
  parseWorkflowFile,
  parseWorkflowHead,
  type Workflow,
  type WorkflowFile,
} from "../../core/domain/workflows/workflow.ts";
import { agentNamesFor } from "./agent-names.ts";
import { splitFrontmatter } from "./frontmatter.ts";

/** Every `.md` below `dir`, and the subfolders that hold their own `WORKFLOW.md`. */
function scan(dir: string, rel: string, out: { md: string[]; subs: string[] }) {
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (existsSync(join(dir, path, "WORKFLOW.md"))) out.subs.push(path);
      else scan(dir, path, out);
    } else if (e.isFile() && e.name.endsWith(".md") && path !== "WORKFLOW.md") {
      out.md.push(path);
    }
  }
}

function readFile(
  dir: string,
  path: string,
  names: AgentNames | undefined,
  kindKeys: readonly string[],
): WorkflowFile {
  const file = join(dir, path);
  const { data } = splitFrontmatter(readFileSync(file, "utf8"), file);
  return parseWorkflowFile(
    data,
    file,
    path,
    basename(path, ".md"),
    kindKeys,
    names,
  );
}

/**
 * Loads the workflow in `dir`; `agentsDir` makes `agent:` keys checked against
 * it. In a plugin (`scope`) a short `agent:` or `planner:` means the plugin's
 * agent, else core's, and loads as its full id (ADR 0154).
 */
export function loadWorkflow(
  dir: string,
  depth = 1,
  agentsDir?: string,
  scope?: PluginScope,
): Workflow {
  const names = agentsDir ? agentNamesFor(agentsDir, scope) : undefined;
  const file = join(dir, "WORKFLOW.md");
  if (!existsSync(file)) {
    throw new AgentConfigError(file, null, "not found");
  }
  if (depth > MAX_DEPTH) {
    throw new AgentConfigError(
      file,
      "depth",
      `workflows nest at most ${MAX_DEPTH} deep`,
    );
  }
  const { data, body } = splitFrontmatter(readFileSync(file, "utf8"), file);
  const head = parseWorkflowHead(data, file, basename(dir));
  const found: { md: string[]; subs: string[] } = { md: [], subs: [] };
  scan(dir, "", found);
  const files = found.md
    .sort()
    .map((p) => readFile(dir, p, names, head.def.fileKeys));
  const subs = found.subs
    .sort()
    .map((p) => loadWorkflow(join(dir, p), depth + 1, agentsDir, scope));
  const wf = buildWorkflow(head, file, { body, dir, depth, files, subs });
  const { planner } = wf.settings;
  if (names && typeof planner === "string") {
    wf.settings.planner = names.resolve(planner);
  }
  return wf;
}

/**
 * The body, without frontmatter, of one file of `wf` (not of a sub-workflow),
 * cut at 64 KB. Throws on a bad path before reading anything.
 */
export function readWorkflowFile(wf: Workflow, file: string): string {
  const entry = workflowFileEntry(wf, file);
  const path = join(wf.dir, entry.path);
  const { body } = splitFrontmatter(readFileSync(path, "utf8"), path);
  return cutFileBody(body);
}

/** The folder `name` means: the first of `owners` that has it, else the shared one. */
export function resolveWorkflow(
  root: string,
  owners: WorkflowOwner[],
  name: string,
): { dir: string; owner: "agent" | "team" | "shared" } {
  return resolveIn(root, owners, name, (dir) =>
    existsSync(join(dir, "WORKFLOW.md")),
  );
}

/** The root files of the workflow in `dir` as steps; throws when it fails to load. */
export function workflowSteps(
  dir: string,
  agentsDir: string,
  scope?: PluginScope,
): WorkflowStep[] {
  return stepsOf(loadWorkflow(dir, 1, agentsDir, scope));
}

/** The workflow `path` (`dev-change/hotfix`) in the folder of its root, or undefined. */
export function workflowAt(
  def: Pick<WorkflowDef, "dir">,
  path: string,
  agentsDir?: string,
  scope?: PluginScope,
): Workflow | undefined {
  return findSub(
    loadWorkflow(def.dir, 1, agentsDir, scope),
    path.split("/").slice(1),
  );
}

/**
 * The workflows `agentId` may read and the prompt block for them. Its own names
 * and its team's are readable (the team's for every member); the prompt lists
 * its own, and the team's only for the lead. A bad folder throws.
 */
export function workflowFields(
  root: string,
  agentId: AgentId,
  own: string[],
  team?: { id: TeamId; role: TeamRole; workflowNames: string[] },
  scope?: PluginScope,
): { workflows: WorkflowDef[]; workflowContext?: string } {
  const agentsDir = join(root, "agents");
  // In a plugin the ids are `<plugin>.<folder>`; the folders are plain.
  const agentOwner: WorkflowOwner = {
    kind: "agent",
    id: folderName(scope?.id, agentId),
  };
  const teamOwner: WorkflowOwner | undefined = team && {
    kind: "team",
    id: folderName(scope?.id, team.id),
  };
  const wanted: {
    owners: WorkflowOwner[];
    name: string;
    inPrompt: boolean;
  }[] = [
    ...own.map((name) => ({
      owners: teamOwner ? [agentOwner, teamOwner] : [agentOwner],
      name,
      inPrompt: true,
    })),
    ...(team?.workflowNames ?? []).map((name) => ({
      owners: teamOwner ? [teamOwner] : [],
      name,
      inPrompt: team?.role === "lead",
    })),
  ];
  const seen = new Set<string>();
  const workflows: WorkflowDef[] = [];
  for (const { owners, name: written, inPrompt } of wanted) {
    // A short name is the plugin's workflow first, then core's shared one (ADR 0154).
    const short = folderName(scope?.id, written);
    let found: ReturnType<typeof resolveWorkflow> & { own: boolean };
    try {
      found = { ...resolveWorkflow(root, owners, short), own: true };
    } catch (err) {
      if (!scope || short.includes(".")) throw err;
      try {
        const coreRoot = corePluginRoot(scope.coreAgentsDir).definitionsDir;
        found = { ...resolveWorkflow(coreRoot, [], short), own: false };
      } catch {
        throw err;
      }
    }
    const name = scope && found.own ? qualify(scope.id, short) : short;
    if (seen.has(name)) continue;
    seen.add(name);
    const wf = found.own
      ? loadWorkflow(found.dir, 1, agentsDir, scope)
      : loadWorkflow(found.dir, 1, scope?.coreAgentsDir);
    workflows.push({
      name,
      description: wf.description,
      dir: found.dir,
      owner: found.owner,
      inPrompt,
      ...(wf.kind !== "sequence" && { kind: wf.kind }),
    });
  }
  const block = workflowBlock(workflows);
  return { workflows, ...(block && { workflowContext: block }) };
}
