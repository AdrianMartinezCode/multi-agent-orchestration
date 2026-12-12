import {
  type CommandContext,
  UsageError,
} from "../../../adapters/cli/commands.ts";
import type { CliCommand } from "../../adapter-types.ts";
import { listFeedback } from "../app/service.ts";
import { feedbackLine } from "../app/view.ts";

/** `pnpm cli feedback [<task_id>] [--json]`. */
export const FEEDBACK_CLI: CliCommand = {
  name: "feedback",
  usage:
    "feedback [<task_id>] [--json]           feedback on task results: rating, status, outcome",
  run(ctx, rest) {
    if (rest.length > 1)
      throw new UsageError("feedback takes at most <task_id>");
    feedback(ctx, {
      ...(rest[0] && { taskId: rest[0] }),
      json: ctx.json,
    });
  },
};

/** Lists feedback on task results and what was done about it (ADR 0126). */
export function feedback(
  ctx: CommandContext,
  opts: { taskId?: string; json: boolean },
): void {
  const list = listFeedback(ctx.store, "human", {
    ...(opts.taskId && { taskId: opts.taskId }),
    limit: 100,
  });
  if (opts.json) {
    ctx.out(JSON.stringify(list, null, 2));
    return;
  }
  if (list.length === 0) {
    ctx.out("no feedback");
    return;
  }
  for (const f of list) {
    ctx.out(feedbackLine(f));
    if (f.comment) ctx.out(`    comment: ${f.comment.replace(/\s+/g, " ")}`);
    if (f.resolution)
      ctx.out(`    outcome: ${f.resolution.replace(/\s+/g, " ")}`);
  }
}
