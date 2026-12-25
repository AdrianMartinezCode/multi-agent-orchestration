import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import {
  type CommandContext,
  UsageError,
} from "../../../adapters/cli/commands.ts";
import { claimsFrom } from "../../../adapters/cli/transcript-claims.ts";
import { humanMessages } from "../../../adapters/cli/transcript-reactions.ts";
import { SqliteTasks } from "../../../adapters/sqlite/tasks.ts";
import type { CliCommand } from "../../adapter-types.ts";
import { type DryRunTranscript, dryRun, reportLines } from "../app/dry-run.ts";
import { giveFeedback, listFeedback } from "../app/service.ts";
import { feedbackLine } from "../app/view.ts";
import {
  REACTION_MODELS,
  type ReactionModel,
  type ReactionSettings,
} from "../domain/values.ts";
import type { ReactionReader } from "../ports/reader.ts";
import { createClaudeReader } from "./claude-reader.ts";

const REACTIONS_USAGE =
  "feedback reactions status|on|off|cap <n>|model haiku|sonnet";

/** `pnpm cli feedback [<task_id>] [--json]`, `feedback reactions ...`, `feedback confirm <fb_id>`. */
export const FEEDBACK_CLI: CliCommand = {
  name: "feedback",
  usage: [
    "feedback [<task_id>] [--json]           feedback on task results: rating, status, outcome",
    "feedback reactions status|on|off        rate tasks from your reactions in a Claude session (off by default)",
    "    reactions cap <n>                   most reads a day (default 40)",
    "    reactions model haiku|sonnet        which model reads them (default haiku)",
    "    reactions dry-run <file>...         read past transcripts with the real reader and print what it would rate (--model, --db; writes nothing)",
    "feedback confirm <fb_id>                make a rating read from a reaction your own",
  ].join("\n  "),
  async run(ctx, rest) {
    if (rest[0] === "reactions") {
      reactions(ctx, rest.slice(1));
      return;
    }
    if (rest[0] === "confirm") {
      await confirm(ctx, rest.slice(1));
      return;
    }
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
    // The rated agent's reviews of proposed notes (ADR 0184).
    for (const a of f.actions) {
      if (a.kind !== "review") continue;
      ctx.out(
        `    review: ${a.agent} ${a.verdict} ${a.op} ${a.scope}/${a.topic}: ${a.reason.replace(/\s+/g, " ")}`,
      );
    }
    if (f.resolution)
      ctx.out(`    outcome: ${f.resolution.replace(/\s+/g, " ")}`);
  }
}

/** The setting as `status` prints it, with the calls made today against the cap. */
function showReactions(ctx: CommandContext): void {
  const s = ctx.store.reactionSettings.get();
  const today = new Date().toISOString().slice(0, 10);
  const used = ctx.store.reactionReads.callsToday(today);
  ctx.out(`reactions: ${s.enabled ? "on" : "off"}`);
  ctx.out(`model: ${s.model}`);
  ctx.out(`daily cap: ${s.dailyCap} (${used} used today, UTC)`);
}

/** Stores the setting with `change` applied; a value out of range is a usage error. */
function setReactions(
  ctx: CommandContext,
  change: Partial<ReactionSettings>,
): void {
  const settings = ctx.store.reactionSettings;
  try {
    settings.put({ ...settings.get(), ...change });
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  showReactions(ctx);
}

/** `feedback reactions status | on | off | cap <n> | model <haiku|sonnet>` (ADR 0172). */
function reactions(ctx: CommandContext, args: string[]): void {
  const [sub, value, ...extra] = args;
  const usage = new UsageError(`usage: ${REACTIONS_USAGE}`);
  if (extra.length > 0) throw usage;
  if (sub === "status" && value === undefined) showReactions(ctx);
  else if ((sub === "on" || sub === "off") && value === undefined)
    setReactions(ctx, { enabled: sub === "on" });
  else if (sub === "cap" && value !== undefined)
    setReactions(ctx, { dailyCap: Number(value) });
  else if (sub === "model" && value !== undefined)
    setReactions(ctx, { model: value as ReactionModel });
  else throw usage;
}

/** A whole transcript as the dry run reads it: the tasks it created and the human's messages. */
function readTranscript(path: string): DryRunTranscript {
  const lines = readFileSync(path, "utf8").split("\n");
  return {
    tasks: claimsFrom(lines)
      .subscribe.map((s) => s.target)
      .filter((t) => t.startsWith("task:"))
      .map((t) => t.slice("task:".length)),
    messages: humanMessages(lines),
  };
}

/**
 * `feedback reactions dry-run <file>... [--model haiku|sonnet] [--db <path>]`
 * (ADR 0172): what the reader would rate in past transcripts, one call per
 * message that has a finished task to be about. The database is opened read
 * only, with no migration; no setting, cap or read is touched, nothing is stored.
 */
export async function dryRunCommand(
  files: string[],
  io: {
    db: string;
    model?: string | undefined;
    out: (line: string) => void;
    reader?: ReactionReader;
  },
): Promise<void> {
  if (files.length === 0) {
    throw new UsageError("feedback reactions dry-run <transcript.jsonl>...");
  }
  const model = io.model ?? "haiku";
  if (!REACTION_MODELS.includes(model as ReactionModel)) {
    throw new UsageError(
      `--model must be one of ${REACTION_MODELS.join(", ")}`,
    );
  }
  const transcripts = files.map(readTranscript);
  const db = new Database(io.db, { readonly: true, fileMustExist: true });
  try {
    const tasks = new SqliteTasks(db);
    const report = await dryRun(
      {
        taskOf: (id) => tasks.get(id),
        reader: io.reader ?? createClaudeReader(),
        model,
      },
      transcripts,
    );
    for (const line of reportLines(report)) io.out(line);
  } finally {
    db.close();
  }
}

/**
 * `feedback confirm <fb_id>`: the person agrees with a rating read from their
 * reaction, so it is given again as their own, the way `give_feedback` does for
 * the same giver (ADR 0172): the row keeps its id and its quote and becomes
 * source `user`. A good rating stays noted (no triage); mixed or bad is triaged.
 */
async function confirm(
  ctx: Parameters<CliCommand["run"]>[0],
  args: string[],
): Promise<void> {
  const [id, ...extra] = args;
  if (!id || extra.length > 0) throw new UsageError("feedback confirm <fb_id>");
  const f = ctx.store.feedback.get(id);
  if (!f) throw new Error(`no feedback ${id}`);
  if (f.source !== "reaction") {
    throw new Error(
      `feedback ${id} is not a reaction (its source is ${f.source}): nothing to confirm`,
    );
  }
  const given = await giveFeedback(await ctx.taskDeps(), f.givenBy, {
    taskId: f.taskId,
    rating: f.rating,
    ...(f.comment && { comment: f.comment }),
    ...(f.quote && { quote: f.quote }),
    source: "user",
    // A good rating with a lesson is not a request: the lesson stays in the
    // comment for the weekly review. A confirmed mixed or bad is triaged.
    ...(f.rating === "good" && { noTriage: true }),
  });
  ctx.out(
    `confirmed ${id}: ${f.rating} on ${f.taskId}, now the person's own rating`,
  );
  ctx.out(given.next);
}
