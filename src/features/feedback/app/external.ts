// Feedback on `/mcp/external` (ADR 0066, 0126): the tools, what get_task
// shows for a finished task, and what the session is told.

import { subscribe } from "../../../core/app/notices.ts";
import { shownTask as shown } from "../../../core/app/queries/task-views.ts";
import { TaskError } from "../../../core/app/task-service.ts";
import { isFinal } from "../../../core/domain/task.ts";
import type { ExternalPart } from "../../types.ts";
import { CATEGORIES, FEEDBACK_STATUSES, RATINGS } from "../domain/values.ts";
import { giveFeedback, listFeedback } from "./service.ts";
import { feedbackView } from "./view.ts";

const taskId = { type: "string", description: "The id create_task returned" };

const str = (v: unknown, name: string): string => {
  if (typeof v !== "string" || v.trim() === "") {
    throw new TaskError(`'${name}' must be a non-empty string`, "bad_request");
  }
  return v.trim();
};

export const FEEDBACK_EXTERNAL: ExternalPart = {
  tools: [
    {
      name: "give_feedback",
      description:
        "Say how the result of a finished task went (yours or one below it). A plain good rating is only recorded. Anything else is triaged by the server's feedback agent in a task you follow: it may propose a lesson for the rated agent's memory (the rated agent reviews each note; the human decides when it is unsure) or hand a change to the system on (built, reviewed and shipped only with approval). Sending it again for the same task replaces your earlier feedback.",
      inputSchema: {
        type: "object",
        properties: {
          task_id: taskId,
          rating: {
            type: "string",
            enum: [...RATINGS],
            description: "good, mixed or bad",
          },
          categories: {
            type: "array",
            items: { type: "string", enum: [...CATEGORIES] },
            description: "Optional labels for what went well or wrong",
          },
          comment: {
            type: "string",
            description:
              "What was good or wrong and what should change, in the user's words where you have them",
          },
          expected: {
            type: "string",
            description: "Optional: what the right result would have been",
          },
          source: {
            type: "string",
            enum: ["user", "model"],
            description:
              "user (default): the person using you judged it; model: you judged it yourself",
          },
        },
        required: ["task_id", "rating"],
      },
      async call(deps, caller, args, session) {
        const out = await giveFeedback(deps, caller, {
          taskId: str(args.task_id, "task_id"),
          rating: args.rating,
          categories: args.categories,
          comment: args.comment,
          expected: args.expected,
          source: args.source,
        });
        // The giver hears how its feedback is triaged (ADR 0118, 0126).
        if (out.triageTask)
          subscribe(
            deps.store,
            { caller, session },
            `task:${out.triageTask.id}`,
          );
        return {
          feedback: out.feedback,
          next: out.next,
          ...(out.triageTask && { triage_task: shown(out.triageTask) }),
        };
      },
    },
    {
      name: "list_feedback",
      description:
        "Feedback you gave, newest first, with its status (noted, new, triaging, applied, handed-off, dismissed), what was done about it and its triage task.",
      inputSchema: {
        type: "object",
        properties: {
          task_id: {
            type: "string",
            description: "Only feedback on this task",
          },
          status: { type: "string", enum: [...FEEDBACK_STATUSES] },
        },
      },
      async call(deps, caller, args) {
        return {
          feedback: listFeedback(deps.store, caller, {
            ...(args.task_id !== undefined && {
              taskId: str(args.task_id, "task_id"),
            }),
            ...(args.status !== undefined && { status: args.status }),
          }),
        };
      },
    },
  ],
  instructions:
    "When a task you created ends, show the user its result and ask how it went if they have not said. Pass what they say to give_feedback (rating good, mixed or bad, with their comment and, if they give it, the expected result). Feedback is how agents learn: the server's feedback agent turns it into memory notes or changes to the system, each approved by the human. Send source model only when the user asked you to judge it yourself.",
  // A finished task shows the caller's feedback, or how to give it (ADR 0126).
  taskView(deps, caller, id) {
    const task = deps.store.tasks.get(id);
    // An eval trial is never rated (ADR 0162).
    if (
      !task ||
      !isFinal(task.state) ||
      task.requestedBy.startsWith("evals:")
    ) {
      return {};
    }
    const given = deps.store.feedback.of(task.id, caller);
    return given
      ? { feedback: feedbackView(deps.store, given) }
      : {
          feedback_hint:
            "Tell the server how this result went with give_feedback, when the user says so.",
        };
  },
  noticeHint: "ask the user how it went, then give_feedback",
};
