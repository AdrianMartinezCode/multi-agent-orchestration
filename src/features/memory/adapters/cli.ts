// `pnpm cli memory [<agent>] [--json]` and `pnpm cli memory import` (ADR 0125).

import {
  type CommandContext,
  UsageError,
} from "../../../adapters/cli/commands.ts";
import { loadAgents } from "../../../adapters/definitions/agents.ts";
import { defaultMemoryRoot } from "../../../adapters/definitions/memory-root.ts";
import type { AgentSpec } from "../../../core/domain/types.ts";
import type { CliCommand } from "../../adapter-types.ts";
import { confirmChange, rejectChange } from "../app/changes.ts";
import { applyImport, knownKeys, planImport } from "../app/import.ts";
import { memoryDir } from "../app/names.ts";
import type { NotesCtx } from "../app/notes.ts";
import { type MemoryTopicView, memoryView } from "../app/view.ts";
import type { MemoryChange } from "../ports/changes.ts";
import { memoryClaude, memoryProjects } from "./cli-views.ts";

const optional = (v: string | boolean | string[] | undefined) =>
  typeof v === "string" ? v : undefined;

/** `pnpm cli memory [<agent>] [--json]` and `pnpm cli memory import`. */
export const MEMORY_CLI: CliCommand = {
  name: "memory",
  usage: `memory [<agent>] [--json]               agents' notes: a count line per agent, or one agent's
                                          role and project topics (--json: the API view)
  memory --projects [--json]              every agent's notes by project, with the human's Claude
                                          notes next to them (--json: GET /api/memory)
  memory --claude [<path>] [--json]       the human's Claude Code notes for a repo (default: the
                                          current directory), read-only (--json: GET /api/memory/claude)
  memory import [--agent <id>] [--dry-run]
                                          move the old agents/<id>/memory/MEMORY.md into scoped
                                          imported topics, then delete it (--dry-run: only print)
  memory changes [--all] [--json]         edits and deletes outside sessions proposed, waiting for you
                                          (--all: decided ones too)
  memory confirm <id>                     apply one proposed change to the note, once
  memory reject <id> [--reason <text>]    drop one proposed change`,
  run(ctx, rest) {
    const root = optional(ctx.flags.memory) ?? defaultMemoryRoot();
    if (rest[0] === "changes") {
      if (rest.length > 1) throw new UsageError("memory changes takes no <id>");
      memoryChanges(ctx, ctx.flags.all === true, ctx.json);
      return;
    }
    if (rest[0] === "confirm" || rest[0] === "reject") {
      const id = rest[1];
      if (id === undefined || rest.length > 2) {
        throw new UsageError(`memory ${rest[0]} takes one <id>`);
      }
      const notes: NotesCtx = {
        store: ctx.store,
        memoryRoot: root,
        definitions: ctx.definitions,
      };
      if (rest[0] === "reject") {
        const reason = optional(ctx.flags.reason);
        ctx.out(
          changeLine(rejectChange(notes, id, reason), reason && ` (${reason})`),
        );
        return;
      }
      ctx.out(changeLine(confirmChange(notes, id)));
      return;
    }
    if (rest[0] === "import") {
      if (rest.length > 1)
        throw new UsageError("memory import takes no <agent>; use --agent");
      const agent = optional(ctx.flags.agent);
      memoryImport(ctx, root, {
        ...(agent !== undefined && { agent }),
        dryRun: ctx.flags["dry-run"] === true,
      });
      return;
    }
    if (ctx.flags.projects === true) {
      if (rest.length > 0)
        throw new UsageError("memory --projects takes no arguments");
      memoryProjects(ctx, optional(ctx.flags.memory), ctx.json);
      return;
    }
    if (ctx.flags.claude === true) {
      if (rest.length > 1)
        throw new UsageError("memory --claude takes at most one <path>");
      memoryClaude(ctx, rest[0] ?? process.cwd(), ctx.json);
      return;
    }
    if (rest.length > 1)
      throw new UsageError("memory takes at most one <agent>");
    memory(ctx, root, rest[0], ctx.json);
  },
};

/** One change as a sentence: what happened or waits, to which note, from what to what. */
function changeLine(c: MemoryChange, extra?: string): string {
  const to = c.op === "delete" ? "delete" : `"${c.newText}"`;
  return `${c.id} ${c.status}${extra ?? ""}: ${c.agent}, topic ${c.topic}, ${c.op}: "${c.oldText}" -> ${to}`;
}

/** Pending changes (or every change with `--all`) outside sessions proposed. */
function memoryChanges(
  ctx: Pick<CommandContext, "store" | "out">,
  all: boolean,
  json: boolean,
): void {
  const changes = all
    ? ctx.store.memoryChanges.all()
    : ctx.store.memoryChanges.pending();
  if (json) {
    ctx.out(JSON.stringify(changes, null, 2));
    return;
  }
  if (changes.length === 0) ctx.out("no pending memory changes");
  for (const c of changes) {
    ctx.out(`${changeLine(c)} (by ${c.proposedBy})`);
  }
}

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
