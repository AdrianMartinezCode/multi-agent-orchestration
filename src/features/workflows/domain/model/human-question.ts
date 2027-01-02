// The question of a `human` node, and what its answer means.

import { MAX_OPTIONS } from "../../../../core/question/domain/model/question.ts";
import { oneLine } from "../../../../core/shared/data-block.ts";
import type { GraphDocument } from "./graph.ts";
import { inputSection, type OuterStep, runPlace } from "./node-brief.ts";
import type { NodeInput } from "./run-inputs.ts";

export type HumanAsk = {
  readonly workflow: string;
  readonly run?: string;
  /** For a nested run. */
  readonly outer?: OuterStep;
  readonly step: string;
  /** The number of the step's execution; said from the second on. */
  readonly round?: number;
  /** Filled already: `instructionsOf`. */
  readonly text: string;
  readonly inputs: readonly NodeInput[];
  readonly documents: readonly GraphDocument[];
  /** From best to worst. */
  readonly options: readonly string[];
  readonly multiple: boolean;
};

export type HumanQuestion = {
  readonly text: string;
  /** Empty when the core cannot offer them all as choices. */
  readonly options: readonly string[];
  readonly multiple: boolean;
};

function howToAnswer(
  to: "human" | "caller",
  offered: boolean,
  multiple: boolean,
): string {
  const many = multiple ? "one or more options" : "one option";
  if (to === "human" && offered) {
    return `Pick ${many}. You may add a note.`;
  }
  const how = multiple ? ", each exactly as written, joined with `, `" : "";
  const first =
    to === "caller"
      ? `Answer with \`reply_task\`: ${many}${how || ", exactly as written"}.`
      : `Type ${many}${how || ", exactly as written"}.`;
  return `${first} To add a note, write \` — \` and the note after it. The one who started the workflow reads any other answer and says what it means.`;
}

/** `caller` is the caller of the owner's task: an agent or an outside session. */
export function humanQuestion(
  ask: HumanAsk,
  to: "human" | "caller",
): HumanQuestion {
  const { options, multiple } = ask;
  const offered = options.length <= MAX_OPTIONS;
  const text = [
    [
      `The workflow \`${oneLine(ask.workflow)}\` has a question at its step \`${oneLine(ask.step)}\`.`,
      ...(ask.run === undefined
        ? []
        : [`It is in run ${runPlace(ask.run, ask.outer)}.`]),
    ].join(" "),
    ...((ask.round ?? 1) > 1 ? [`This is round ${ask.round}.`] : []),
    ask.text,
    ...inputSection(ask),
    ...ask.documents.flatMap((d) => [`## ${oneLine(d.name)}`, d.text]),
    [
      "Options, from best to worst:",
      ...options.map((o) => `- ${oneLine(o)}`),
    ].join("\n"),
    howToAnswer(to, offered, multiple),
  ].join("\n\n");
  return { text, options: offered ? options : [], multiple };
}

export type AnswerReading =
  | {
      readonly kind: "read";
      readonly outcome: string;
      readonly choices: readonly string[];
      readonly text: string;
    }
  | { readonly kind: "unclear" };

type Picked = { readonly choices: readonly string[]; readonly text: string };

/**
 * Every way to read `answer` as options joined with `, ` and then ` — text`.
 * Stops at two: that is enough to know that it is not clear.
 */
function readings(
  options: readonly string[],
  multiple: boolean,
  answer: string,
): readonly Picked[] {
  const found = new Map<string, Picked>();
  const walk = (rest: string, before: readonly string[]): void => {
    for (const option of options) {
      const written = option.trim();
      if (found.size > 1) return;
      if (!written || before.includes(option) || !rest.startsWith(written)) {
        continue;
      }
      const choices = [...before, option];
      const after = rest.slice(written.length);
      const text = remarkOf(options, after);
      if (text !== undefined) {
        const key = JSON.stringify([[...choices].sort(), text]);
        found.set(key, { choices, text });
      }
      if (multiple && after.startsWith(", ")) walk(after.slice(2), choices);
    }
  };
  walk(answer, []);
  return [...found.values()];
}

/**
 * The text after the picks: none, ` — text`, or the lines under them. Undefined
 * when `after` is neither, or when a line under the picks is itself an option.
 */
function remarkOf(
  options: readonly string[],
  after: string,
): string | undefined {
  if (after === "") return "";
  if (after.startsWith(" — ")) {
    const text = after.slice(3);
    return text !== "" && text === text.trim() ? text : undefined;
  }
  if (!/^[ \t\r]*\n/.test(after)) return undefined;
  const text = after.trim();
  const written = new Set(options.map((o) => o.trim()));
  const another = text.split("\n").some((line) => written.has(line.trim()));
  return another ? undefined : text;
}

/**
 * Reads the text that the core stores for an answer (`Question.answerText`).
 * `options` are the outcomes from best to worst.
 */
export function readAnswer(
  options: readonly string[],
  multiple: boolean,
  answer: string,
): AnswerReading {
  const [only, other] = readings(options, multiple, answer.trim());
  const outcome = options.findLast((o) => only?.choices.includes(o));
  if (!only || other || outcome === undefined) return { kind: "unclear" };
  return { kind: "read", outcome, ...only };
}
