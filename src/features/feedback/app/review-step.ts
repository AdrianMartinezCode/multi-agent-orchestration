// The rated agent reviews a note proposed for it before anyone else is asked
// (ADR 0184). The step acts only on the gate's `ask` from amend_memory/4; an
// accept is a one-shot grant for that exact note, a reject is a deny, and
// anything else goes to the human as before.

import type {
  BaseContext,
  ChainContext,
  ChainState,
  Interceptor,
} from "../../../core/app/chain/types.ts";
import { siblingSpec } from "../../../core/app/task-guards.ts";
import { isFinal } from "../../../core/domain/task.ts";
import type { AgentSpec } from "../../../core/domain/types.ts";
import type { GateInput } from "../../../ports/gate.ts";
import {
  listTopics,
  matchingNotes,
  noteText,
  type Topic,
} from "../../memory/app/files.ts";
import { memoryDir, scopeDir } from "../../memory/app/names.ts";
import { projectOf } from "../../memory/app/scope.ts";
import type { Feedback, FeedbackAction as Recorded } from "../ports/store.ts";
import type { NoteReviewer, NoteReviewInput } from "./note-review.ts";
import type { AmendMemory, FeedbackAction } from "./tools.ts";

/** After this many rejected notes in one triage task, no more are reviewed. */
export const REJECTIONS_MAX = 3;

const ASK_RULE = "amend_memory/4";

/** Unset until the server or a test chooses; a chosen null is kept. */
let reviewer: NoteReviewer | null | undefined;
/** The feedback with a review running: one at a time for each. */
const underReview = new Set<string>();

/** The reviewer the step calls; null sends every note to the human. */
export function setNoteReviewer(next: NoteReviewer | null): void {
  reviewer = next;
}

/** The server's reviewer, unless one was already chosen (a test's). */
export function defaultNoteReviewer(next: NoteReviewer): void {
  if (reviewer === undefined) reviewer = next;
}

export const noteReviewStep: Interceptor<BaseContext> = {
  stage: "gate",
  id: "feedback:note-review",
  async run(state, next) {
    const asked = state.gateResult;
    const action = state.action as unknown as FeedbackAction | undefined;
    if (
      asked?.decision !== "ask" ||
      asked.rule !== ASK_RULE ||
      action?.kind !== "amend_memory"
    ) {
      return next();
    }
    // Only a bus tool call proposes a note, so this is the bus call's state.
    await review(state as unknown as ChainState, action, next);
  },
};

type Note = Pick<AmendMemory, "op" | "scope" | "topic" | "note">;

const sameNote = (a: Note, b: Note) =>
  a.op === b.op &&
  a.scope === b.scope &&
  a.topic === b.topic &&
  a.note === b.note;

/** Denies the call, lets it be audited, then says why in place of the rule. */
async function refuse(
  state: ChainState,
  next: () => Promise<void>,
  content: string,
) {
  state.gateResult = { decision: "deny", rule: ASK_RULE };
  await next();
  state.outcome = { ...state.outcome, content };
}

const rejection = (agent: string, reason: string, rejected: number) =>
  `error: ${agent} rejected this note: ${reason} (tries left: ${Math.max(0, REJECTIONS_MAX - rejected)})`;

async function review(
  state: ChainState,
  action: AmendMemory,
  next: () => Promise<void>,
) {
  const { ctx } = state;
  const { store, actionKey } = ctx.approvals;
  const input = state.input as GateInput;
  const feedback = store.feedback.get(action.feedbackId);
  const task = feedback?.triageTaskId;
  if (!feedback || !task) return next();

  const key = actionKey(input);
  const cards = store.approvals
    .pending()
    .filter((a) => a.agent === input.agent);
  if (cards.some((a) => a.key === key)) return next();

  const reviews = feedback.actions.filter(
    (a): a is Extract<Recorded, { kind: "review" }> =>
      a.kind === "review" && a.task === task,
  );
  const rejected = reviews.filter((r) => r.verdict === "reject").length;
  const spec = siblingSpec(ctx.definitions, feedback.agent);
  const topic = spec ? topicOf(ctx, spec, feedback, action) : undefined;
  // A forget may quote any fragment, so it is compared, reviewed and recorded
  // as the whole note it matches.
  let text = action.note;
  if (action.op === "forget" && spec) {
    const hits = matchedTexts(topic, action.note);
    const [hit] = hits;
    if (hits.length !== 1 || hit === undefined) {
      const error = `error: a forget must match one note; '${action.note}' matches ${hits.length} in topic '${action.topic}'`;
      return refuse(state, next, error);
    }
    text = hit;
    // Another fragment of the same note has another key: one card is enough.
    const dir = dirOf(ctx, spec, feedback, action.scope);
    const card = cards.find((a) => {
      if (a.action !== "amend_memory") return false;
      const asked = a.args as Omit<AmendMemory, "kind">;
      const other = store.feedback.get(asked.feedbackId);
      const theirs = matchedTexts(topic, asked.note);
      return (
        asked.op === "forget" &&
        asked.agent === action.agent &&
        asked.scope === action.scope &&
        asked.topic === action.topic &&
        // Project notes are per project: the same text elsewhere is another note.
        other !== null &&
        dirOf(ctx, spec, other, asked.scope) === dir &&
        theirs.length === 1 &&
        theirs[0] === hit
      );
    });
    if (card) {
      const error = `error: a forget of this note already waits for the human (request ${card.id}, quoting '${card.args.note}'); nothing new was asked`;
      return refuse(state, next, error);
    }
  }
  const proposed = { ...action, note: text };
  const earlier = reviews.filter((r) => sameNote(r, proposed));
  const refused = earlier.find((r) => r.verdict === "reject");
  if (refused) {
    const text = rejection(feedback.agent, refused.reason, rejected);
    return refuse(state, next, text);
  }
  const written = feedback.actions.some(
    (a) => a.kind === "memory" && sameNote(a, action),
  );
  if (written && earlier.some((r) => r.verdict === "accept")) {
    return refuse(state, next, "already saved");
  }
  // Reviewed once already: never ask again, so a human's no stands.
  if (earlier.length > 0) return next();

  if (rejected >= REJECTIONS_MAX) {
    const text = `error: ${rejected} notes were already rejected in this task; resolve the feedback instead`;
    return refuse(state, next, text);
  }
  if (!reviewer || !spec) return next();
  if (underReview.has(feedback.id)) {
    const text = "error: a note is under review; call again after it";
    return refuse(state, next, text);
  }

  // The write would refuse this too, but only after an accept was used up.
  if (action.op === "remember" && !topic && !action.description) {
    const text = `error: topic '${action.topic}' is new; give it a description`;
    return refuse(state, next, text);
  }

  underReview.add(feedback.id);
  const answer = await reviewer
    .review(reviewInput(ctx, feedback, spec, proposed, topic))
    .finally(() => underReview.delete(feedback.id));
  const { verdict, reason, costUsd } = answer;

  const record = () => {
    store.feedback.addAction(feedback.id, {
      kind: "review",
      op: action.op,
      scope: action.scope,
      topic: action.topic,
      note: proposed.note,
      agent: feedback.agent,
      verdict,
      reason,
      model: answer.model,
      costUsd,
      task,
      at: new Date(ctx.clock.now()).toISOString(),
    });
    if (costUsd) {
      for (const t of store.tasks.chain(task))
        store.tasks.addCost(t.id, costUsd);
    }
  };

  const now = store.tasks.get(task);
  if (!now || isFinal(now.state)) {
    store.transaction(record);
    const text = `error: task ${task} has ended; the note was not saved`;
    return refuse(state, next, text);
  }
  if (verdict === "reject") {
    store.transaction(record);
    const text = rejection(feedback.agent, reason, rejected + 1);
    return refuse(state, next, text);
  }
  // The review takes a while: the fragment must still match the note it saw.
  if (action.op === "forget") {
    const hits = matchedTexts(
      topicOf(ctx, spec, feedback, action),
      action.note,
    );
    if (hits.length !== 1 || hits[0] !== proposed.note) {
      store.transaction(record);
      const text = `error: the note '${action.note}' matches changed during the review; nothing was removed`;
      return refuse(state, next, text);
    }
  }

  const { kind, ...args } = action;
  if (verdict === "accept") {
    store.transaction(() => {
      record();
      const { approval } = store.approvals.request({
        agent: input.agent,
        thread: ctx.trigger.thread,
        messageId: ctx.trigger.id,
        action: kind,
        args,
        key,
        rule: ASK_RULE,
      });
      store.approvals.decide(approval.id, true, reason, feedback.agent);
    });
    // The gate now finds the grant, and settle uses it.
    state.gateResult = await ctx.gate(input);
    return next();
  }

  store.transaction(record);
  // The approval card prints its arguments, so the human sees the review.
  state.label = {
    action: kind,
    args: { ...args, review: { by: feedback.agent, verdict, reason } },
  };
  await next();
}

/** The text of each note of the topic that a forget's `part` matches. */
const matchedTexts = (topic: Topic | undefined, part: string) =>
  topic ? matchingNotes(topic, part).map(noteText) : [];

/** The rated agent's folder for the scope, in the rated task's project. */
function dirOf(
  ctx: ChainContext,
  spec: AgentSpec,
  feedback: Feedback,
  scope: AmendMemory["scope"],
) {
  const { store } = ctx.approvals;
  const thread =
    store.tasks.get(feedback.taskId)?.thread ?? `task:${feedback.taskId}`;
  return scopeDir(
    memoryDir(ctx.agent.memoryRoot, feedback.agent),
    projectOf(store, spec, thread),
    scope,
  );
}

/** The rated agent's topic the note is for. */
const topicOf = (
  ctx: ChainContext,
  spec: AgentSpec,
  feedback: Feedback,
  action: AmendMemory,
): Topic | undefined =>
  listTopics(dirOf(ctx, spec, feedback, action.scope)).find(
    (t) => t.name === action.topic,
  );

/** What the rated agent sees: the note, the feedback, the task and its notes. */
function reviewInput(
  ctx: ChainContext,
  feedback: Feedback,
  spec: AgentSpec,
  action: AmendMemory,
  topic: Topic | undefined,
): NoteReviewInput {
  const rated = ctx.approvals.store.tasks.get(feedback.taskId);
  const { rating, categories, comment, expected, givenBy, source } = feedback;
  return {
    systemPrompt: spec.systemPrompt,
    note: {
      op: action.op,
      scope: action.scope,
      topic: action.topic,
      text: action.note,
      ...(action.description && { description: action.description }),
    },
    feedback: {
      rating,
      categories,
      ...(comment && { comment }),
      ...(expected && { expected }),
      givenBy,
      source,
    },
    task: {
      state: rated?.state ?? "unknown",
      input: rated?.input ?? "",
      result: rated?.result ?? rated?.error ?? "",
    },
    memory: (topic?.notes.map(noteText) ?? []).join("\n"),
  };
}
