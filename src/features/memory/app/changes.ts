// Outside sessions propose edits and deletes of agents' notes; a note changes
// only when the human confirms that one change (ADR 0169). The change record
// holds the exact note id and texts, and confirm applies exactly that, once:
// it is not an approval (ADR 0037), which an agent's retried call would use up.
import { TaskError } from "../../../core/app/task-service.ts";
import type { MemoryChange } from "../ports/changes.ts";
import { noteText, writeTopic } from "./files.ts";
import { findNote, type NotesCtx } from "./notes.ts";
import { NOTE_MAX } from "./render.ts";

/** Confirming or rejecting a change that is no longer pending, or whose note moved on (HTTP 409). */
export class ChangeConflictError extends Error {}

export type ProposeInput =
  | { agent: string; noteId: string; op: "delete" }
  | { agent: string; noteId: string; op: "edit"; text: string };

const TAG = /\s*<!-- msg:[^>]*-->\s*$/;

/**
 * Stores a proposal and changes nothing on disk. `not_found` for an unknown
 * agent or note, `bad_request` for a read-only topic or a text that may not be
 * a note. A newer proposal for the same note replaces the earlier one.
 */
export function proposeChange(
  ctx: NotesCtx,
  caller: string,
  input: ProposeInput,
): MemoryChange {
  const found = findNote(ctx, input.agent, input.noteId);
  if (!found) {
    throw new TaskError(
      `note ${input.noteId} not found in the memory of ${input.agent}`,
      "not_found",
    );
  }
  const { note, topic } = found;
  if (note.read_only) {
    throw new TaskError(
      `topic '${note.topic}' is read-only (the old MEMORY.md)`,
      "bad_request",
    );
  }
  let newText: string | null = null;
  if (input.op === "edit") {
    newText = input.text.replace(/\s+/g, " ").trim();
    if (newText === "") throw new TaskError("text is empty", "bad_request");
    if (newText.length > NOTE_MAX) {
      throw new TaskError(
        `the text has ${newText.length} characters; keep it to ${NOTE_MAX}`,
        "bad_request",
      );
    }
    if (
      newText.includes("<!--") ||
      newText.includes("-->") ||
      noteText(newText) !== newText
    ) {
      throw new TaskError("text may not hold a msg tag", "bad_request");
    }
    if (newText === note.text) {
      throw new TaskError("text is the note's current text", "bad_request");
    }
    if (topic.notes.some((n) => noteText(n) === newText)) {
      throw new TaskError(
        `another note in topic '${note.topic}' already says that`,
        "bad_request",
      );
    }
  }
  return ctx.store.memoryChanges.propose({
    agent: input.agent,
    scope: note.scope,
    projectKey: note.project?.key ?? null,
    topic: note.topic,
    noteId: note.id,
    op: input.op,
    oldText: note.text,
    newText,
    proposedBy: caller,
  });
}

const notPending = (c: MemoryChange) =>
  new ChangeConflictError(`change ${c.id} is ${c.status}, not pending`);

/**
 * The human's Confirm: applies exactly the stored change once. The note is
 * read again first; when it is gone or says something else than the change's
 * old text, the change becomes `stale` and the file is not touched.
 */
export function confirmChange(ctx: NotesCtx, id: string): MemoryChange {
  const out = ctx.store.transaction(() => {
    const { memoryChanges } = ctx.store;
    const change = memoryChanges.get(id);
    if (!change) throw new TaskError(`change ${id} not found`, "not_found");
    if (change.status !== "pending") throw notPending(change);
    const found = findNote(ctx, change.agent, change.noteId);
    const stale = (why: string) => ({
      stale: memoryChanges.decide(id, "stale", "human", why),
    });
    if (!found || found.note.text !== change.oldText) {
      return stale("the note changed since the proposal");
    }
    const { topic, line } = found;
    const at = topic.notes.indexOf(line);
    if (change.op === "delete") {
      topic.notes.splice(at, 1);
    } else {
      const text = change.newText ?? "";
      if (topic.notes.some((n) => noteText(n) === text)) {
        return stale("another note in the topic now says that");
      }
      const tag = TAG.exec(line)?.[0].trim();
      topic.notes[at] = tag ? `${text} ${tag}` : text;
    }
    writeTopic(found.dir, topic);
    return { applied: memoryChanges.decide(id, "applied", "human") };
  });
  if ("stale" in out) {
    throw new ChangeConflictError(
      `change ${id} is stale: ${out.stale.reason}; the note was not changed`,
    );
  }
  return out.applied;
}

/** The human's Reject: marks a pending change rejected; the notes stay as they are. */
export function rejectChange(
  ctx: NotesCtx,
  id: string,
  reason?: string,
): MemoryChange {
  return ctx.store.transaction(() => {
    const { memoryChanges } = ctx.store;
    const change = memoryChanges.get(id);
    if (!change) throw new TaskError(`change ${id} not found`, "not_found");
    if (change.status !== "pending") throw notPending(change);
    return memoryChanges.decide(id, "rejected", "human", reason);
  });
}
