import {
  type CommandContext,
  UsageError,
} from "../../../adapters/cli/commands.ts";
import type { CliCommand } from "../../adapter-types.ts";
import { answerQuestion, fromText } from "../app/answer.ts";

/** `pnpm cli questions` and `pnpm cli answer <id> "<text>"` (ADR 0055). */
export const QUESTIONS_CLI: CliCommand[] = [
  {
    name: "questions",
    usage:
      "questions                               list questions agents asked you",
    run: (ctx) => questions(ctx),
  },
  {
    name: "answer",
    usage:
      'answer <id> "<text>"                    answer one (an exact option, or free text)',
    run(ctx, rest) {
      const [id, text] = rest;
      if (!id || text === undefined || rest.length > 2) {
        throw new UsageError('answer needs <id> "<text>"');
      }
      answer(ctx, id, text);
    },
  },
];

/** Lists pending questions from agents, oldest first (ADR 0055). */
export function questions(ctx: CommandContext): void {
  const pending = ctx.store.questions.pending();
  if (pending.length === 0) ctx.out("no pending questions");
  for (const q of pending) {
    const options = q.options.length
      ? `  [${q.options.join(" | ")}]${q.multiple ? " (several)" : ""}`
      : "";
    ctx.out(
      `${q.id}  ${q.agent}  ${q.question}${options}  (thread ${q.thread})`,
    );
  }
}

/** Answers one question: an exact option is chosen, other text is free text. */
export function answer(ctx: CommandContext, id: string, text: string): void {
  const q = ctx.store.questions.get(id);
  if (!q) throw new Error(`no question ${id}`);
  const { question } = answerQuestion(
    { store: ctx.store },
    id,
    fromText(q, text),
  );
  ctx.out(
    `answered ${question.id}: ${question.agent} gets "${question.answer}"`,
  );
}
