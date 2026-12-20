// Notes of any agent as an outside session sees them (ADR 0169): a stable id per
// note, where it came from, and a lookup by id inside one agent's folder.
import { createHash } from "node:crypto";
import { join } from "node:path";
import { TaskError } from "../../../core/app/task-service.ts";
import { taskIdOf } from "../../../core/domain/task.ts";
import type { Definitions } from "../../../ports/definitions.ts";
import type { MessageQueue } from "../../../ports/store/queue.ts";
import type { Transactional } from "../../../ports/store/store.ts";
import type { MemoryChangeRepos } from "../ports/changes.ts";
import {
  listTopics,
  memoryFiles,
  noteText,
  readLegacy,
  type Topic,
} from "./files.ts";
import { memoryDir } from "./names.ts";

/** What listing and changing notes read: the message and feedback a note's tag names, and the change records. */
export type NotesStore = Pick<MessageQueue, "get"> &
  Transactional &
  MemoryChangeRepos & {
    readonly feedback?: {
      get(id: string): { taskId: string; createdAt: string } | null;
    };
  };

export type NotesCtx = {
  store: NotesStore;
  /** Where agents' notes live. */
  memoryRoot: string;
  definitions: Pick<Definitions, "hasAgent" | "agentsDir">;
};

export type NoteView = {
  id: string;
  agent: string;
  scope: "role" | "project";
  project: { key: string; path: string | null } | null;
  topic: string;
  text: string;
  origin_task: string | null;
  created: string | null;
  topic_modified: string | null;
  read_only: boolean;
  pending_change: string | null;
};

export type NoteFilter = {
  scope?: "role" | "project";
  project?: string;
  topic?: string;
};

/** A note found by id, with what a write needs. */
export type FoundNote = {
  note: NoteView;
  /** The note's line in the topic file, msg tag kept. */
  line: string;
  topic: Topic;
  /** The scope folder holding the topic file. */
  dir: string;
};

/** `n_` and 12 hex of a hash of where the note is and what it says: the same text gives the same id, an edit a new one. */
export function noteId(
  agent: string,
  scope: "role" | "project",
  projectKey: string | null,
  topic: string,
  text: string,
): string {
  const hash = createHash("sha256")
    .update([agent, scope, projectKey ?? "", topic, text].join("\0"))
    .digest("hex");
  return `n_${hash.slice(0, 12)}`;
}

/** The folders of one existing agent's notes; `not_found` for a name that is no agent (so `../x` never reaches a path). */
export function agentFolders(
  ctx: NotesCtx,
  agent: string,
): { memDir: string; agentDir: string } {
  if (!ctx.definitions.hasAgent(agent)) {
    throw new TaskError(`no agent '${agent}'`, "not_found");
  }
  return {
    memDir: memoryDir(ctx.memoryRoot, agent),
    agentDir: join(ctx.definitions.agentsDir, agent),
  };
}

/** Where a note of the tag came from: its task and when. */
function origin(
  store: NotesStore,
  note: string,
): { task: string | null; created: string | null } {
  const tag = /<!-- msg:([^>]*?)\s*-->\s*$/.exec(note)?.[1];
  if (!tag) return { task: null, created: null };
  if (tag.startsWith("fb_")) {
    const fb = store.feedback?.get(tag);
    return fb
      ? { task: fb.taskId, created: fb.createdAt }
      : { task: null, created: null };
  }
  const msg = store.get(tag);
  return msg
    ? { task: taskIdOf(msg.thread), created: msg.createdAt }
    : { task: null, created: null };
}

type Located = {
  scope: "role" | "project";
  project: { key: string; path: string | null } | null;
  dir: string;
  topic: Topic;
};

/** Every topic of one agent: legacy, role, then each project folder. */
function locate(ctx: NotesCtx, agent: string): Located[] {
  const { memDir, agentDir } = agentFolders(ctx, agent);
  const legacy = readLegacy(agentDir);
  const role = join(memDir, "role");
  return [
    ...(legacy
      ? [{ scope: "role" as const, project: null, dir: role, topic: legacy }]
      : []),
    ...listTopics(role).map((topic) => ({
      scope: "role" as const,
      project: null,
      dir: role,
      topic,
    })),
    ...memoryFiles()
      .projects(memDir)
      .flatMap(({ key, dir, path }) =>
        listTopics(dir).map((topic) => ({
          scope: "project" as const,
          project: { key, path },
          dir,
          topic,
        })),
      ),
  ];
}

function viewsOf(
  ctx: NotesCtx,
  agent: string,
  at: Located,
  pending: Map<string, string>,
): { view: NoteView; note: string }[] {
  const { scope, project, topic } = at;
  return topic.notes.map((note) => {
    const text = noteText(note);
    const id = noteId(agent, scope, project?.key ?? null, topic.name, text);
    const from = origin(ctx.store, note);
    return {
      note,
      view: {
        id,
        agent,
        scope,
        project,
        topic: topic.name,
        text,
        origin_task: from.task,
        created: from.created,
        topic_modified: topic.modified,
        read_only: topic.readOnly === true,
        pending_change: pending.get(id) ?? null,
      },
    };
  });
}

const pendingOf = (ctx: NotesCtx, agent: string) =>
  new Map(ctx.store.memoryChanges.pending(agent).map((c) => [c.noteId, c.id]));

/** One agent's notes, by scope, project and topic; the legacy topic is listed read-only. */
export function listNotes(
  ctx: NotesCtx,
  agent: string,
  filter: NoteFilter = {},
): NoteView[] {
  const pending = pendingOf(ctx, agent);
  return locate(ctx, agent)
    .filter(
      (at) =>
        (filter.scope === undefined || at.scope === filter.scope) &&
        (filter.project === undefined || at.project?.key === filter.project) &&
        (filter.topic === undefined || at.topic.name === filter.topic),
    )
    .flatMap((at) => viewsOf(ctx, agent, at, pending).map((v) => v.view));
}

/** The note with this id in this agent's folder, with its topic and where to write it; null when none. */
export function findNote(
  ctx: NotesCtx,
  agent: string,
  id: string,
): FoundNote | null {
  const pending = pendingOf(ctx, agent);
  for (const at of locate(ctx, agent)) {
    const hit = viewsOf(ctx, agent, at, pending).find((v) => v.view.id === id);
    if (hit) {
      return { note: hit.view, line: hit.note, topic: at.topic, dir: at.dir };
    }
  }
  return null;
}
