// The Claude notes views of `pnpm cli memory` (ADR 0151): every agent's notes
// by project, and the human's Claude Code notes for one repo. Read only.
import type { CommandContext } from "../../../adapters/cli/commands.ts";
import { claudeNotes } from "../app/claude.ts";
import type { MemoryOverview } from "../app/overview.ts";
import type { MemoryTopicView } from "../app/view.ts";
import type { ClaudeNotes } from "../ports/claude-notes.ts";
import { loadOverview } from "./load-overview.ts";

const topicLines = (topics: MemoryTopicView[], indent: string): string[] =>
  topics.flatMap((t) => [
    `${indent}${t.name} (${t.notes.length} notes${t.modified ? `, ${t.modified.slice(0, 10)}` : ""}): ${t.description}`,
    ...t.notes.map((n) => `${indent}  - ${n}`),
  ]);

const claudeLines = (c: ClaudeNotes, indent: string): string[] => {
  if (!c.exists) return [`${indent}no Claude notes in ${c.dir}`];
  const hooks = new Map(c.index.map((e) => [e.file, e.hook]));
  return c.notes.map((n) => {
    const text = n.description || hooks.get(n.file) || "";
    return `${indent}${n.file}${n.type ? ` (${n.type})` : ""}${text ? `: ${text}` : ""}`;
  });
};

/** `memory --projects`: agents' topics by project, with the Claude notes beside them. */
export function memoryProjects(
  ctx: CommandContext,
  memoryRoot: string | undefined,
  json: boolean,
): void {
  const view: MemoryOverview = loadOverview(
    ctx.agentsDir,
    memoryRoot,
    ctx.store,
    ctx.definitions.plugins().plugins,
  );
  if (json) {
    ctx.out(JSON.stringify(view, null, 2));
    return;
  }
  ctx.out(`memory in ${view.root}; Claude notes in ${view.claudeDir}`);
  for (const r of view.roles) {
    ctx.out(`\nrole notes of ${r.agent}`);
    for (const l of topicLines(r.topics, "  ")) ctx.out(l);
  }
  for (const p of view.projects) {
    ctx.out(`\nproject ${p.path ?? `${p.key} (path unknown)`}`);
    for (const a of p.agents) {
      ctx.out(`  ${a.agent}:`);
      for (const l of topicLines(a.topics, "    ")) ctx.out(l);
    }
    if (p.claude) {
      ctx.out("  Claude notes:");
      for (const l of claudeLines(p.claude, "    ")) ctx.out(l);
    }
  }
}

/** `memory --claude [<path>]`: the human's Claude Code notes for one repo. */
export function memoryClaude(
  ctx: CommandContext,
  repo: string,
  json: boolean,
): void {
  const notes = claudeNotes().notesFor(repo);
  if (json) {
    ctx.out(JSON.stringify(notes, null, 2));
    return;
  }
  ctx.out(`Claude notes for ${notes.project} in ${notes.dir}`);
  for (const l of claudeLines(notes, "  ")) ctx.out(l);
}
