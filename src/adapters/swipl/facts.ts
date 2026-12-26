// GateInput + agent specs → the facts and action term the Prolog rules
// decide on (ADR 0032). TypeScript only normalises values here: paths are
// resolved, whitespace squashed. Every decision is made by the rules.
import { createHash } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import { qualifiedSkill } from "../../core/domain/skills.ts";
import type { AgentSpec } from "../../core/domain/types.ts";
import { isFeatureAction, registry } from "../../features/registry.ts";
import type { GateInput } from "../../ports/gate.ts";
import { capabilityFacts, capabilityTool } from "../capabilities/registry.ts";
import { realPath, workspaceRoots } from "../git/workspace.ts";
import type { Fact, PlValue } from "./engine.ts";
import { realPrefix, searchFacts } from "./search-facts.ts";

/** Claude Code tools that write a file, and the input key holding its path. */
const EDIT_TOOLS: Record<string, string> = {
  Edit: "file_path",
  Write: "file_path",
  MultiEdit: "file_path",
  NotebookEdit: "notebook_path",
};

/** Claude Code tools that read files (ADR 0087). */
const READ_TOOLS = new Set(["Read", "Grep", "Glob", "LS", "NotebookRead"]);

/**
 * The path a read tool reads, undefined when it names none (it then reads
 * its working directory). A Glob pattern or a Grep glob is part of the path:
 * absolute, it is the path; relative, it sits under `path` or the working
 * directory, so a rule on the path sees `**\/evals-holdout/*.md` too.
 */
function readPath(
  tool: string,
  args: Record<string, unknown>,
): string | undefined {
  let base: string | undefined;
  for (const key of ["file_path", "notebook_path", "path"]) {
    const value = args[key];
    if (typeof value === "string" && value) {
      base = value;
      break;
    }
  }
  const extra =
    tool === "Glob" ? args.pattern : tool === "Grep" ? args.glob : undefined;
  if (typeof extra !== "string" || !extra) return base;
  if (extra.startsWith("/")) return extra;
  return base === undefined ? extra : `${base.replace(/\/+$/, "")}/${extra}`;
}

export const squash = (s: string) => s.trim().replace(/\s+/g, " ");

/**
 * Facts about agents: `agent/1`, `route/2`, `can_message/2`, `bash_prefix/2`, `web/1`,
 * `subagents/1`, `kind/2`, `accepts_tasks_from/2` (ADR 0065), `workspace_root/2` (ADR 0073),
 * `named_subagent/2` (ADR 0069), `own_skill/2` (ADR 0078), `own_tool/2` and
 * `risky_tool/2` for its `agent.ts` tools (ADR 0082), `manages_tasks/1` (ADR 0090),
 * `capability/2` for each capability it uses (ADR 0100), the facts features declare (ADR 0128),
 * and `team/1`, `team_lead/2`, `team_member/2` (ADR 0096).
 */
export function agentFacts(specs: AgentSpec[]): Fact[] {
  return [...teamFacts(specs), ...pluginRepoFacts(specs), ...specFacts(specs)];
}

/** Where each plugin agent says its repo is, once per plugin: `plugin_repo/2` (ADR 0164). */
function pluginRepoFacts(specs: AgentSpec[]): Fact[] {
  const repos = new Map<string, string>();
  for (const s of specs) {
    if (s.plugin && s.repoDir && !repos.has(s.plugin)) {
      repos.set(s.plugin, realPath(s.repoDir));
    }
  }
  return [...repos].map(([plugin, dir]) => ({
    name: "plugin_repo",
    args: [plugin, dir],
  }));
}

/** `team/1` once per team, `team_member/2` and `team_lead/2`, team first (ADR 0096). */
function teamFacts(specs: AgentSpec[]): Fact[] {
  const teams = new Set<string>();
  const facts: Fact[] = [];
  for (const s of specs) {
    if (!s.team) continue;
    if (!teams.has(s.team)) {
      teams.add(s.team);
      facts.push({ name: "team", args: [s.team] });
    }
    facts.push({ name: "team_member", args: [s.team, s.id] });
    if (s.teamRole === "lead") {
      facts.push({ name: "team_lead", args: [s.team, s.id] });
    }
  }
  return facts;
}

/** Each feature's facts for one agent; only the names it declared (ADR 0128). */
function featureFacts(spec: AgentSpec): Fact[] {
  return registry.features.flatMap((f) =>
    (f.facts?.(spec) ?? []).map((fact) => {
      if (registry.factNames.get(fact.name) !== f.id) {
        throw new Error(
          `feature '${f.id}' did not declare fact '${fact.name}'`,
        );
      }
      return fact;
    }),
  );
}

function specFacts(specs: AgentSpec[]): Fact[] {
  return specs.flatMap((s) => [
    { name: "agent", args: [s.id] },
    { name: "route", args: [s.id, s.route.replace("-", "_")] },
    { name: "kind", args: [s.id, s.kind ?? "static"] },
    ...(s.plugin ? [{ name: "plugin_of", args: [s.id, s.plugin] }] : []),
    ...s.canMessage.map((to) => ({ name: "can_message", args: [s.id, to] })),
    ...(s.acceptsTasksFrom ?? []).map((from) => ({
      name: "accepts_tasks_from",
      args: [s.id, from],
    })),
    ...workspaceRoots(s).map((dir) => ({
      name: "workspace_root",
      args: [s.id, dir],
    })),
    ...s.bash.map((p) => ({ name: "bash_prefix", args: [s.id, squash(p)] })),
    ...(s.web ? [{ name: "web", args: [s.id] }] : []),
    ...(s.managesTasks ? [{ name: "manages_tasks", args: [s.id] }] : []),
    ...featureFacts(s),
    ...(s.capabilities ?? []).map((c) => ({
      name: "capability",
      args: [s.id, c.name],
    })),
    ...(s.subagents ? [{ name: "subagents", args: [s.id] }] : []),
    ...(s.subagentDefs ?? []).map((d) => ({
      name: "named_subagent",
      args: [s.id, d.name],
    })),
    ...(s.tools ?? []).flatMap((t) => [
      { name: "own_tool", args: [s.id, t.name] },
      ...(t.risky ? [{ name: "risky_tool", args: [s.id, t.name] }] : []),
    ]),
    ...(s.workflows ?? []).map((w) => ({
      name: "own_workflow",
      args: [s.id, w.name],
    })),
    ...(s.workflows ?? [])
      .filter((w) => w.kind === "adaptive")
      .map((w) => ({ name: "adaptive_workflow", args: [s.id, w.name] })),
    // An own skill by bare and plugin name; a shared one only by the name
    // Claude uses (`shared:<name>`, or `shared.<plugin>:<name>` for a
    // plugin's), so its bare name never matches an own skill (ADR 0127, 0155).
    ...(s.skills ?? []).flatMap((k) =>
      k.shared
        ? [{ name: "own_skill", args: [s.id, qualifiedSkill(s.id, k.name)] }]
        : [
            { name: "own_skill", args: [s.id, k.name] },
            { name: "own_skill", args: [s.id, qualifiedSkill(s.id, k.name)] },
          ],
    ),
  ]);
}

/**
 * Facts for one decision: the acting agent's spec from the input (read this
 * turn), every other agent from `specs`. No spec for the actor, no facts.
 * `addressed_team/1` says the action came in as `team:<id>` (ADR 0096);
 * `capability_denied/2` and `capability_risky/2` come from the capability
 * registry (ADR 0100).
 */
export function decisionFacts(input: GateInput, specs: AgentSpec[]): Fact[] {
  return [...specFactsOf(input, specs), ...contextFacts(input)];
}

/** The facts built from the specs: the actor's from the input, the others' from `specs`. */
export function specFactsOf(input: GateInput, specs: AgentSpec[]): Fact[] {
  const others = specs.filter((s) => s.id !== input.agent);
  return agentFacts(input.spec ? [input.spec, ...others] : others);
}

/** The facts of the decision itself: thread, task, team and capabilities. */
export function contextFacts(input: GateInput): Fact[] {
  return [
    ...threadFacts(input),
    ...taskFacts(input),
    ...readFacts(input),
    ...browserFacts(input),
    ...(input.team ? [{ name: "addressed_team", args: [input.team] }] : []),
    ...capabilityFacts(),
  ];
}

/**
 * For a read tool: `read_real/1`, the path with its symlinks resolved when that
 * differs from the one in the action term, and what a search could reach
 * (`search-facts.ts`, ADR 0195).
 */
function readFacts({ action, workdir }: GateInput): Fact[] {
  if (isFeatureAction(action) || action.kind !== "tool") return [];
  if (!READ_TOOLS.has(action.tool)) return [];
  const path = readPath(action.tool, action.input);
  const full = path && workdir ? resolve(workdir, path) : path;
  const real = full && isAbsolute(full) ? realPrefix(full) : full;
  return [
    ...(real !== full && real ? [{ name: "read_real", args: [real] }] : []),
    ...searchFacts(action.tool, action.input, workdir),
  ];
}

/** `acting_workdir/1` for a browser call: its own mockups are under it (ADR 0195). */
function browserFacts({ action, workdir }: GateInput): Fact[] {
  if (isFeatureAction(action) || action.kind !== "tool" || !workdir) return [];
  if (capabilityTool(action.tool)?.capability.name !== "browser") return [];
  return [{ name: "acting_workdir", args: [resolve(workdir)] }];
}

/** `task_depth/1`, `task_chain_agent/1`, `open_tasks/1`, `budget_left/1`, `task_over_budget/0` (ADR 0067), `task_landed/1` and `task_registered/1` (ADR 0161), `acting_workspace/1` (ADR 0164). */
function taskFacts({ task }: GateInput): Fact[] {
  if (!task) return [];
  return [
    ...(task.depth !== undefined
      ? [{ name: "task_depth", args: [task.depth] }]
      : []),
    ...(task.chainAgents ?? []).map((a) => ({
      name: "task_chain_agent",
      args: [a],
    })),
    ...(task.openTasks !== undefined
      ? [{ name: "open_tasks", args: [task.openTasks] }]
      : []),
    ...(task.budgetLeft !== undefined
      ? [{ name: "budget_left", args: [task.budgetLeft] }]
      : []),
    ...(task.overBudget ? [{ name: "task_over_budget", args: [] }] : []),
    ...(task.landedCheckouts ?? []).map((c) => ({
      name: "task_landed",
      args: [c],
    })),
    ...(task.registeredPlugins ?? []).map((p) => ({
      name: "task_registered",
      args: [p],
    })),
    ...(task.workspace
      ? [{ name: "acting_workspace", args: [realPath(task.workspace)] }]
      : []),
  ];
}

/** `thread_hops/1`, `thread_turns/1` and `tainted/0` for the decision's thread. */
function threadFacts({ thread }: GateInput): Fact[] {
  if (!thread) return [];
  return [
    { name: "thread_hops", args: [thread.hops] },
    { name: "thread_turns", args: [thread.turns] },
    ...(thread.tainted ? [{ name: "tainted", args: [] }] : []),
  ];
}

/**
 * The action as a nested list the rules turn into a term with `=..`:
 * `[send, To]`, `[ask_human]`,`[tool, Name, Info]` with Info one of
 * `[edit, AbsPath | none, Workdir | none]`, `[bash, Raw, Squashed]`,
 * `[read, AbsPath, Workdir | none]` (ADR 0087),
 * `[capability, Name, Tool, Target | none]` for `mcp__<capability>__<tool>` (ADR 0100), `[none]`;
 * `[turn]` for running a claimed message; `[create_task, Agent, Workspace | none]`,
 * `[update_task]` (ADR 0065); `[reply_task, Rel]` (ADR 0114), `[cancel_task, Rel]`, `[get_task, Rel]`,
 * `[list_tasks, mine | all]` (ADR 0090);
 * a feature action's term as its feature gives it (ADR 0128); `[custom_tool, Name, InputJson]`
 * for an `agent.ts` tool, its input in the term so a grant covers that call (ADR 0082); `[other, Kind]` for an action
 * kind the gate does not know.
 */
export function actionTerm(input: GateInput): PlValue[] {
  const { action } = input;
  // A feature tool's action: the feature gives its term (ADR 0128).
  if (isFeatureAction(action)) {
    const feature = registry.terms.get(action.kind);
    return feature ? feature.term(action, input) : ["other", action.kind];
  }
  switch (action.kind) {
    case "send_message":
      return ["send", action.to];
    case "turn":
      return ["turn"];
    case "tool":
      return ["tool", action.tool, toolInfo(input, action.tool, action.input)];
    case "custom_tool":
      return ["custom_tool", action.tool, JSON.stringify(action.input)];
    default:
      return ["other", String((action as { kind: unknown }).kind)];
  }
}

/**
 * What a grant matches (ADR 0037): the agent and the action list, so a retry
 * with a different Bash `description` or edit content still matches. Bash
 * keeps its raw command: whitespace such as a newline can change what runs.
 */
export function actionKey(input: GateInput): string {
  return createHash("sha256")
    .update(JSON.stringify([input.agent, actionTerm(input)]))
    .digest("hex");
}

function toolInfo(
  { workdir }: GateInput,
  tool: string,
  args: Record<string, unknown>,
): PlValue[] {
  const key = EDIT_TOOLS[tool];
  if (key) {
    const path = args[key];
    const dir = workdir ? resolve(workdir) : "none";
    if (typeof path !== "string") return ["edit", "none", dir];
    return ["edit", workdir ? resolve(workdir, path) : path, dir];
  }
  // A capability's tool, and what it reaches (ADR 0100).
  const cap = capabilityTool(tool);
  if (cap) {
    const target = cap.capability.target?.(cap.tool, args);
    return ["capability", cap.capability.name, cap.tool, target ?? "none"];
  }
  // Which subagent the Agent tool starts (ADR 0069).
  if (tool === "Agent" || tool === "Task") {
    const type = args.subagent_type;
    return ["subagent", typeof type === "string" ? type : "none"];
  }
  // Which skill the Skill tool loads (ADR 0078).
  if (tool === "Skill") {
    const skill = args.skill;
    return ["skill", typeof skill === "string" ? skill : "none"];
  }
  if (tool === "Bash") {
    const cmd = typeof args.command === "string" ? args.command : "";
    return ["bash", cmd, squash(cmd)];
  }
  // Which file or folder a read-only tool reads (ADR 0087), so an agent's own
  // rules can keep it out of a folder; the gate itself still allows any read.
  if (READ_TOOLS.has(tool)) {
    const dir = workdir ? resolve(workdir) : "none";
    const path = readPath(tool, args);
    if (path === undefined) return ["read", dir, dir];
    return ["read", workdir ? resolve(workdir, path) : path, dir];
  }
  return ["none"];
}
