// remember, recall and forget (ADR 0125). Every write is synchronous, with no
// await between read and write: turns share one process, so no two interleave.

import type { AgentSpec } from "../../../core/domain/types.ts";
import type { Repositories } from "../../../ports/store/store.ts";
import { recallClaude } from "./claude.ts";
import {
  addNote,
  listTopics,
  noteText,
  readTopic,
  removeNote,
  writeTopic,
} from "./files.ts";
import { checkTopic, LEGACY_TOPIC, memoryDir, scopeDir } from "./names.ts";
import { NOTE_MAX, TOPIC_NOTES_MAX } from "./render.ts";
import { projectOf } from "./scope.ts";

export type MemoryToolContext = {
  spec: Pick<AgentSpec, "id" | "workspace">;
  store: Pick<Repositories, "tasks">;
  /** The trigger's thread: it decides the project. */
  thread: string;
  /** The trigger's message id, kept on new notes. */
  tag?: string;
  memoryRoot: string;
};

/** Role notes hold in any project; project notes in one repo only (ADR 0125). */
export type MemoryScope = "role" | "project";

export type RememberAction = {
  kind: "remember";
  note: string;
  scope: MemoryScope;
  topic: string;
  description?: string;
  always?: boolean;
};
export type RecallAction = {
  kind: "recall";
  scope: MemoryScope;
  topic: string;
};
export type ForgetAction = {
  kind: "forget";
  scope: MemoryScope;
  topic: string;
  note: string;
};
/** Reads one of the human's Claude Code notes for the turn's project (ADR 0151). */
export type RecallClaudeAction = {
  kind: "recall";
  scope: "claude";
  topic: string;
};
/** What remember, recall and forget ask for. */
export type MemoryAction =
  | RememberAction
  | RecallAction
  | RecallClaudeAction
  | ForgetAction;

export const NO_PROJECT =
  "this turn has no project; use scope role or a task that names a workspace";

/** Runs one memory action; the reply text starts with `error:` on failure. */
export function runMemoryTool(
  action: MemoryAction,
  ctx: MemoryToolContext,
): string {
  const repo = projectOf(ctx.store, ctx.spec, ctx.thread);
  if (action.scope === "claude") {
    return repo === null
      ? `error: ${NO_PROJECT}`
      : recallClaude(repo, action.topic);
  }
  const { scope, topic } = action;
  const agentMem = memoryDir(ctx.memoryRoot, ctx.spec.id);
  if (scope === "project" && repo === null) return `error: ${NO_PROJECT}`;
  if (action.kind === "recall") {
    const dir = scopeDir(agentMem, repo, scope) as string;
    const t = topic === LEGACY_TOPIC ? null : safeRead(dir, topic);
    if (!t) {
      const names = listTopics(dir).map((x) => x.name);
      return `error: no ${scope} topic '${topic}'; topics: ${names.join(", ") || "none"}`;
    }
    return [
      `${scope} topic ${t.name}: ${t.description}`,
      ...t.notes.map((n) => `- ${noteText(n)}`),
    ].join("\n");
  }
  const bad = checkTopic(topic);
  if (bad) return `error: ${bad}`;
  if (action.kind === "forget") return forget(agentMem, repo, action);
  return remember(agentMem, repo, action, ctx.tag);
}

const safeRead = (dir: string, topic: string) =>
  checkTopic(topic) ? null : readTopic(dir, topic);

function remember(
  agentMem: string,
  repo: string | null,
  action: RememberAction,
  tag?: string,
): string {
  const note = action.note.replace(/\s+/g, " ").trim();
  if (note.length > NOTE_MAX) {
    return `error: the note has ${note.length} characters; keep it to ${NOTE_MAX}`;
  }
  const existing = readTopic(
    scopeDir(agentMem, repo, action.scope) as string,
    action.topic,
  );
  if (!existing && !action.description) {
    return `error: topic '${action.topic}' is new; give it a description`;
  }
  const topic = existing ?? {
    name: action.topic,
    description: "",
    always: false,
    modified: null,
    notes: [],
  };
  if (action.description) topic.description = action.description;
  if (action.always !== undefined) topic.always = action.always;
  const fresh = !topic.notes.some((n) => noteText(n) === note);
  if (fresh && topic.notes.length >= TOPIC_NOTES_MAX) {
    return `error: topic '${action.topic}' has ${TOPIC_NOTES_MAX} notes; forget or merge some first`;
  }
  const changed =
    addNote(topic, note, tag) ||
    action.description !== undefined ||
    action.always !== undefined;
  if (!changed) return "already saved";
  // Only now create the project folder and its `.path`.
  writeTopic(scopeDir(agentMem, repo, action.scope, true) as string, topic);
  if (!fresh) return "already saved";
  return `saved to ${action.scope} memory, topic ${topic.name} (${topic.notes.length} notes)`;
}

function forget(
  agentMem: string,
  repo: string | null,
  action: { scope: MemoryScope; topic: string; note: string },
): string {
  const dir = scopeDir(agentMem, repo, action.scope) as string;
  const topic = readTopic(dir, action.topic);
  if (!topic) return `error: no ${action.scope} topic '${action.topic}'`;
  const hits = removeNote(topic, action.note);
  if (hits.length === 0) {
    return `error: no note in '${action.topic}' contains '${action.note}'`;
  }
  if (hits.length > 1) {
    return `error: ${hits.length} notes match; quote more of one: ${hits.map((h) => `"${h}"`).join(", ")}`;
  }
  writeTopic(dir, topic);
  return `removed from ${action.scope} memory, topic ${topic.name} (${topic.notes.length} notes left)`;
}
