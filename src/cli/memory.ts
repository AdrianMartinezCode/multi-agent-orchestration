// `pnpm cli memory [<agent>] [--json]` and `pnpm cli memory import` (ADR 0125).
import { loadAgents } from "../agent.ts";
import { applyImport, knownKeys, planImport } from "../memory/import.ts";
import { memoryDir } from "../memory/names.ts";
import { type MemoryTopicView, memoryView } from "../memory/view.ts";
import type { AgentSpec } from "../types.ts";
import type { CommandContext } from "./commands.ts";

const notesIn = (topics: MemoryTopicView[]) =>
  topics.reduce((n, t) => n + t.notes.length, 0);

const viewOf = (memoryRoot: string, id: string, dir: string) =>
  memoryView(memoryDir(memoryRoot, id), dir);

/** One count line per agent, or one agent's topics in every scope. */
export function memory(
  ctx: CommandContext,
  memoryRoot: string,
  agent: string | undefined,
  json: boolean,
): void {
  const agents = loadAgents(ctx.agentsDir, memoryRoot);
  if (agent === undefined) {
    for (const a of agents) {
      const v = viewOf(memoryRoot, a.id, a.dir);
      const topics = v.projects.flatMap((p) => p.topics);
      ctx.out(
        `${a.id}: role ${v.role.length} topics (${notesIn(v.role)} notes), ${v.projects.length} projects, ${topics.length} topics (${notesIn(topics)} notes)`,
      );
    }
    return;
  }
  const found = agents.find((a) => a.id === agent);
  if (!found) throw new Error(`no agent '${agent}'`);
  const v = viewOf(memoryRoot, found.id, found.dir);
  if (json) {
    ctx.out(JSON.stringify(v, null, 2));
    return;
  }
  ctx.out(`memory of ${found.id} in ${v.dir}`);
  const groups = [
    { title: "role", topics: v.role },
    ...v.projects.map((p) => ({
      title: `project ${p.key} (${p.path ?? "path unknown"})`,
      topics: p.topics,
    })),
  ];
  for (const g of groups) {
    ctx.out(`\n${g.title}`);
    if (g.topics.length === 0) ctx.out("  no topics");
    for (const t of g.topics) {
      const marks = [
        t.always && "always",
        t.readOnly && "read-only",
        `${t.notes.length} notes`,
        t.modified?.slice(0, 10),
      ].filter(Boolean);
      ctx.out(`  ${t.name} (${marks.join(", ")}): ${t.description}`);
      for (const n of t.notes) ctx.out(`    - ${n}`);
    }
  }
}

/** Moves each agent's old MEMORY.md into scoped `imported` topics. */
export function memoryImport(
  ctx: CommandContext,
  memoryRoot: string,
  opts: { agent?: string; dryRun: boolean },
): void {
  const all = loadAgents(ctx.agentsDir, memoryRoot);
  const agents = all.filter(
    (a) => opts.agent === undefined || a.id === opts.agent,
  );
  if (opts.agent !== undefined && agents.length === 0) {
    throw new Error(`no agent '${opts.agent}'`);
  }
  // Keys come from every agent's workspace, not only the ones imported.
  const specs = all.flatMap((a): AgentSpec[] => {
    try {
      return [a.load()];
    } catch {
      return [];
    }
  });
  const keys = knownKeys(ctx.store, specs);
  let any = false;
  for (const a of agents) {
    const plan = planImport(a.dir, keys);
    if (!plan) continue;
    any = true;
    const counts = [
      `role: ${plan.role.length}`,
      ...plan.projects.map((p) => `${p.key}: ${p.notes.length}`),
    ].join(", ");
    if (!opts.dryRun) applyImport(memoryDir(memoryRoot, a.id), plan);
    ctx.out(
      `${a.id}: ${counts}; ${opts.dryRun ? "would delete" : "deleted"} ${plan.file}`,
    );
  }
  if (!any) ctx.out("no old MEMORY.md to import");
}
