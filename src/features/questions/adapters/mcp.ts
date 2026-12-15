// The one tool an outside session has for a question: it relays its human's
// answer, which does nothing until the human confirms it on the page (ADR 0144).
// This file never imports `answerQuestion`; agents are never offered the tool.

import { TaskError } from "../../../core/app/task-service.ts";
import type { ExternalPart, ExternalTool } from "../../types.ts";
import { proposeAnswer } from "../app/relay.ts";

const strings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === "string");

const ANSWER_QUESTION: ExternalTool = {
  name: "answer_question",
  description:
    "Relays your human's own answer to a question an agent asked them (shown in a task's notices). It does nothing until the human confirms it on the page. Never answer for them.",
  inputSchema: {
    type: "object",
    properties: {
      question_id: { type: "string", description: "From the notice" },
      choices: {
        type: "array",
        items: { type: "string" },
        description: "Options the human chose",
      },
      text: { type: "string", description: "The human's own words" },
    },
    required: ["question_id"],
  },
  call: async (deps, caller, args) => {
    const { question_id: id, choices, text } = args;
    if (
      typeof id !== "string" ||
      (choices !== undefined && !strings(choices)) ||
      (text !== undefined && typeof text !== "string")
    ) {
      throw new TaskError(
        "expected question_id (string), choices? (string[]), text? (string)",
        "bad_request",
      );
    }
    const { question, taskId } = proposeAnswer(deps, caller, id, {
      ...(choices !== undefined && { choices }),
      ...(text !== undefined && { text }),
    });
    return {
      id: question.id,
      status: "proposed",
      answer: question.proposal?.answer,
      confirm_on: `/tasks/${taskId}`,
    };
  },
};

export const QUESTIONS_EXTERNAL: ExternalPart = { tools: [ANSWER_QUESTION] };
