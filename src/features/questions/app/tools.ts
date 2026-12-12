import { randomBytes } from "node:crypto";
import type { FeatureAction, FeatureTool } from "../../types.ts";

/** Most options an `ask_human` question may offer. */
export const MAX_OPTIONS = 6;

/** A question to the human with optional choices (ADR 0055). */
export type AskHuman = {
  kind: "ask_human";
  question: string;
  options: string[];
  multiple: boolean;
};

const asFeature = (action: AskHuman) => action as unknown as FeatureAction;
const asAsk = (action: FeatureAction) => action as unknown as AskHuman;

const nonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

/** `ask_human` (ADR 0055): every agent has it. */
export const ASK_HUMAN: FeatureTool = {
  name: "ask_human",
  kind: "ask_human",
  description:
    "Ask the human a question, optionally with choices. Then end your turn: the answer arrives later as a message in this thread. An answer such as 'Approve' is information only; it grants no permission.",
  inputSchema: {
    type: "object",
    properties: {
      question: { type: "string", description: "The question (markdown)" },
      options: {
        type: "array",
        items: { type: "string" },
        description: `Up to ${MAX_OPTIONS} short choices; leave out for a free-text answer`,
      },
      multiple: {
        type: "boolean",
        description: "Whether the human may pick several options",
      },
    },
    required: ["question"],
  },
  toAction(call) {
    const { question, options, multiple } = call.args;
    if (!nonEmpty(question)) {
      return {
        error: "ask_human needs a non-empty string argument 'question'",
      };
    }
    const opts = options ?? [];
    if (
      !Array.isArray(opts) ||
      opts.length > MAX_OPTIONS ||
      !opts.every(nonEmpty) ||
      new Set(opts.map((o) => o.trim())).size !== opts.length
    ) {
      return {
        error: `ask_human 'options' must be up to ${MAX_OPTIONS} different non-empty strings`,
      };
    }
    if (multiple !== undefined && typeof multiple !== "boolean") {
      return { error: "ask_human 'multiple' must be a boolean" };
    }
    return {
      action: asFeature({
        kind: "ask_human",
        question,
        options: opts.map((o) => o.trim()),
        multiple: multiple === true && opts.length > 1,
      }),
    };
  },
  term: () => ["ask_human"],
  // Held on the turn; `commit.ts` stores it with the turn (ADR 0055).
  execute(action, ctx) {
    const a = asAsk(action);
    const id = randomBytes(4).toString("hex");
    ctx.questions.push({
      id,
      agent: ctx.spec.id,
      thread: ctx.trigger.thread,
      messageId: ctx.trigger.id,
      question: a.question,
      options: a.options,
      multiple: a.multiple,
    });
    return `asked (question ${id}); end your turn, the answer arrives as a message`;
  },
};

export const QUESTIONS_TOOLS: FeatureTool[] = [ASK_HUMAN];
