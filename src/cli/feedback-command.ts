import { listFeedback } from "../feedback/service.ts";
import { feedbackLine } from "../feedback/view.ts";
import type { CommandContext } from "./commands.ts";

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
