// `shapes runs`, `run`, `decide`, `revise` and `cancel-run`: the human's view
// of runs and what the human may do with one.

import { readFileSync } from "node:fs";
import { table } from "../../../../../adapters/in/cli/table.ts";
import { UsageError } from "../../../../../adapters/in/cli/usage-error.ts";
import { CancelRunCommand } from "../../../commands/cancel-run/cancel-run.command.ts";
import { DecideNodeCommand } from "../../../commands/decide-node/decide-node.command.ts";
import { ReviseRunCommand } from "../../../commands/revise-run/revise-run.command.ts";
import type { StepDecision } from "../../../domain/model/engine-decide.ts";
import { sentRecord } from "../../../domain/model/run-record.ts";
import { CountWorkflowUseQuery } from "../../../queries/count-workflow-use/count-workflow-use.query.ts";
import { GetRunQuery } from "../../../queries/get-run/get-run.query.ts";
import { ListRunsQuery } from "../../../queries/list-runs/list-runs.query.ts";
import { type Ctx, one } from "./format.cli.ts";
import { harmless, recordLines } from "./run-record.cli.ts";

const NEWEST = 20;

/** JSON escapes C0 itself; the rest that a terminal reads is escaped here. */
const asJson = (v: unknown): string =>
  JSON.stringify(v).replace(
    /[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/** A flag that takes a value, when given. */
const textFlag = ({ flags }: Ctx, name: string): string | undefined => {
  const given = flags[name];
  return typeof given === "string" ? given : undefined;
};

/** `--task` is a list, since other commands take several. */
const taskFlag = ({ flags }: Ctx): string | undefined => {
  const given = flags.task;
  if (!Array.isArray(given)) return undefined;
  if (given.length > 1) {
    throw new UsageError("shapes runs takes one --task");
  }
  return given[0];
};

export function listRunsCommand(ctx: Ctx, args: string[]): void {
  if (args.length > 0) throw new UsageError("shapes runs takes no argument");
  const task = taskFlag(ctx);
  const shape = textFlag(ctx, "shape");
  const list = ctx.features.runs.list.execute(
    new ListRunsQuery(
      "human",
      task === undefined ? "all" : { task },
      ctx.flags.all === true ? Number.MAX_SAFE_INTEGER : NEWEST,
      undefined,
      shape === undefined ? {} : { shape },
    ),
  );
  if (ctx.json) {
    ctx.out(asJson(list));
    return;
  }
  if (list.runs.length === 0) {
    ctx.out("no runs");
    return;
  }
  const rows = list.runs.map((r) => [
    r.status === "open" ? "*" : " ",
    r.id,
    r.workflow,
    r.result ? `${r.status} ${r.result}` : r.status,
    r.owner.agent,
    r.owner.task,
    `$${r.spentUsd.toFixed(2)}`,
    r.startedAt,
  ]);
  for (const line of table(rows)) ctx.out(harmless(line));
  if (list.more > 0) ctx.out(`and ${list.more} more; --all shows them`);
}

export function workflowUseCommand(ctx: Ctx, args: string[]): void {
  if (args.length > 0) throw new UsageError("shapes use takes no argument");
  const use = ctx.features.runs.countUse.execute(new CountWorkflowUseQuery());
  if (ctx.json) {
    ctx.out(asJson(use));
    return;
  }
  const counts = ["used", "adapted", "drawn", "kept"] as const;
  const rows = use.map((u) => [u.agent, ...counts.map((c) => String(u[c]))]);
  for (const line of table([["agent", ...counts], ...rows])) {
    ctx.out(harmless(line));
  }
}

export function showRunCommand(ctx: Ctx, args: string[]): void {
  const run = ctx.features.runs.get.execute(
    new GetRunQuery(one(args, "run needs <id>"), "human"),
  );
  if (ctx.json) {
    ctx.out(asJson(sentRecord(run)));
    return;
  }
  for (const line of recordLines(run)) ctx.out(line);
}

const REVISE_USAGE =
  "shapes revise <run> [--file <graph.json>] [--budget <usd>] [--reason <text>], with --file or --budget";

function graphOf(file: string): Record<string, unknown> {
  const text = readFileSync(file, "utf8");
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${file} does not read as JSON: ${(e as Error).message}`);
  }
}

export async function reviseRunCommand(
  ctx: Ctx,
  args: string[],
): Promise<void> {
  const id = one(args, REVISE_USAGE);
  const file = textFlag(ctx, "file");
  const budget = textFlag(ctx, "budget");
  const usd = budget === undefined ? undefined : Number(budget);
  if (file === undefined && usd === undefined) {
    throw new UsageError(REVISE_USAGE);
  }
  if (usd !== undefined && !(Number.isFinite(usd) && usd > 0)) {
    throw new UsageError(`--budget must be above 0, got '${budget}'`);
  }
  const answer = await ctx.features.runs.revise.execute(
    new ReviseRunCommand("human", id, {
      ...(file !== undefined && { graph: graphOf(file) }),
      ...(usd !== undefined && { budgetUsd: usd }),
      reason: textFlag(ctx, "reason") ?? "revised by the human",
    }),
  );
  if (answer.kind === "refused") {
    throw new UsageError(
      answer.problems.map((p) => `${p.at}: ${p.problem}`).join("\n"),
    );
  }
  ctx.out(`revised ${id}`);
}

export function cancelRunCommand(ctx: Ctx, args: string[]): void {
  const id = one(args, "cancel-run needs <id>");
  const canceled = ctx.features.runs.cancel.execute(
    new CancelRunCommand(
      id,
      "human",
      undefined,
      textFlag(ctx, "reason") ?? "canceled by the human",
    ),
  );
  ctx.out(
    canceled
      ? `canceled ${id}, with its tasks`
      : `${id} is over already: nothing was canceled`,
  );
}

const DECIDE_USAGE =
  "shapes decide <run> <step> take|again|skip|end|fail [<outcome>] [--item <n>] [--outputs <json>]";

function decisionOf(ctx: Ctx, kind: string, on?: string): StepDecision {
  const outputs = textFlag(ctx, "outputs");
  const take = kind === "take";
  if (
    !["take", "again", "skip", "end", "fail"].includes(kind) ||
    take !== (on !== undefined) ||
    (!take && outputs !== undefined)
  ) {
    throw new UsageError(DECIDE_USAGE);
  }
  let parsed: unknown;
  try {
    parsed = outputs === undefined ? undefined : JSON.parse(outputs);
  } catch {
    throw new UsageError("--outputs must be a JSON object");
  }
  return {
    kind,
    ...(on !== undefined && { on }),
    ...(parsed !== undefined && { outputs: parsed }),
  } as StepDecision;
}

function itemFlag(ctx: Ctx): number | undefined {
  const given = textFlag(ctx, "item");
  if (given === undefined) return undefined;
  const n = Number(given);
  if (!Number.isInteger(n) || n < 1) {
    throw new UsageError(`--item must be a positive integer, got '${given}'`);
  }
  return n;
}

export function decideRunCommand(ctx: Ctx, args: string[]): void {
  const [run, step, kind, on, extra] = args;
  if (!run || !step || !kind || extra !== undefined) {
    throw new UsageError(DECIDE_USAGE);
  }
  const item = itemFlag(ctx);
  const answer = ctx.features.runs.decideNode.execute(
    new DecideNodeCommand("human", run, step, decisionOf(ctx, kind, on), {
      ...(item !== undefined && { item }),
      // The human's own word is the approval that a step may need.
      approved: true,
    }),
  );
  if (answer.kind === "refused") {
    throw new UsageError(answer.problems.join("\n"));
  }
  ctx.out(`decided: ${kind} on ${step} of ${run}`);
}
