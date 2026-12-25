import { UsageError } from "../../../adapters/cli/commands.ts";
import { fsDefinitions } from "../../../adapters/definitions/definitions.ts";
import type { TaskServiceDeps } from "../../../core/app/task-service.ts";
import { corePluginRoot } from "../../../core/domain/plugin-root.ts";
import type { CliCommand } from "../../adapter-types.ts";
import {
  registeredRoots,
  registryFileFor,
} from "../../plugins/adapters/wiring.ts";
import { labellingView, MAX_LABELLING_LIMIT } from "../app/labelling.ts";
import { calibrationRows, LabelError, recordLabel } from "../app/labels.ts";
import {
  calibrationLines,
  labellingLines,
  labellingSettingsLine,
  reportListLines,
  runLines,
  runListLines,
  scorecardLines,
  selfMeasuresLines,
} from "../app/render.ts";
import { openReport, parseReport, reportView } from "../app/reports.ts";
import type { RunSuite } from "../app/runner.ts";
import { SAMPLE_CAP_USD, SAMPLE_MAX_ITEMS } from "../app/sample.ts";
import { readSelfMeasures } from "../app/self-measures.ts";
import { type EvalsService, MAX_TRIALS, runsReader } from "../app/service.ts";
import { parseSince, ScorecardsError, scorecardsView } from "../app/view.ts";
import {
  isAmountUsd,
  isLabellingState,
  isRunningLimit,
  LABELLING_STATES,
} from "../domain/labelling.ts";
import type { ReportStatus } from "../ports/store.ts";
import { labelDeps } from "./label-deps.ts";
import { labelItem, labellingDepsFor } from "./labelling.ts";
import { reportDepsFor } from "./reports.ts";
import { scorecardsInput } from "./scorecards.ts";
import { evalsService, loadAllCases } from "./service.ts";

type Flags = Readonly<Record<string, string | boolean | string[] | undefined>>;

const SUITES = ["regression", "capability", "holdout"];

const REPORT_STATUSES: string[] = ["open", "investigating", "closed"];

/** A flag that holds one value, or undefined; a bare flag or a list is a usage error. */
function one(flags: Flags, name: string): string | undefined {
  const v = flags[name];
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new UsageError(`--${name} needs a value`);
  return v;
}

/** A number flag; `ok` says what a good one is, `what` names it in the error. */
function numberFlag(
  flags: Flags,
  name: string,
  ok: (n: number) => boolean,
  what: string,
): number | undefined {
  const raw = one(flags, name);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (raw.trim() === "" || !ok(n)) {
    throw new UsageError(`--${name} must be ${what}, got '${raw}'`);
  }
  return n;
}

/** `pnpm cli evals scorecard | run | runs | show | labelling` (ADR 0162 §2, §6). */
export const EVALS_CLI: CliCommand = {
  name: "evals",
  usage:
    "evals scorecard [<target>]              scorecards of agents and teams: success, rating, policy, weeks, versions\n" +
    "      [--since <ISO or Nd>] [--json]    (target: an agent id or team:<id>; none = all)\n" +
    "  evals run <target> [--suite <s>]      run a target's cases as real tasks; prints the run id at once,\n" +
    "      [--trials <k>] [--budget <usd>]   then waits for the grades (needs `serve` on this database)\n" +
    "  evals runs [<target>] [--json]        runs, newest first\n" +
    "  evals show <run_id> [--json]          one run: cases by trials, verdicts, reasons, pass@1, pass^k, policy and denials\n" +
    "  evals label <task_id> <rubric> pass|fail   your label of a judged task; prints its split (train, dev or test)\n" +
    "  evals calibration [--rubric <r>] [--json]  each judge against the labels: n, TPR, TNR, kappa and the calibrated flag\n" +
    `  evals judge [--target <t>] [--since <YYYY-MM-DD> | --stale] [--max-items <n>]  judge the week's sample of real tasks (rated ones, up to 5 per target), then those whose rubric changed since (--stale: only these); costs money, capped at $${SAMPLE_CAP_USD} and ${SAMPLE_MAX_ITEMS} new items (or --max-items) a call\n` +
    "  evals self [--since <ISO or Nd>] [--json]  how the evals team does: proposals confirmed, judge agreement, findings made cases, spend per week\n" +
    "  evals report <target> --kind <k> [--task <id>]... [--expected <text>] <what>  report something that looked wrong (kind: bug, bad-decision, suspicious, regression, other);\n" +
    "      a bug, bad-decision or regression (or a second report on the target in a week) starts an investigation, about $3 (needs `serve` on this database)\n" +
    "  evals reports [--target <t>] [--status open|investigating|closed] [--json]  the reports, newest first, with verdicts\n" +
    "  evals labelling [--state <s>] [--json]  judged items and their automatic labelling: queued, working, labelled, needs_human or failed\n" +
    "  evals labelling on|off [--max-running <n>] [--daily-usd <x>] [--task-usd <y>]  the labelling switch and its limits\n" +
    "  evals labelling run <task_id>:<rubric> [--trial] [--agent <id>]  label one item now and print the task id (needs `serve` on this database); --trial records nothing",
  async run(ctx, rest) {
    const [sub, ...args] = rest;
    switch (sub) {
      case "scorecard":
        return scorecard(ctx, args);
      case "run":
        return startRun(ctx, args);
      case "runs":
        return runs(ctx, args);
      case "show":
        return show(ctx, args);
      case "label":
        return label(ctx, args);
      case "calibration":
        return calibration(ctx, args);
      case "judge":
        return judgeCommand(ctx, args, evalsService(await ctx.taskDeps()));
      case "self":
        return self(ctx, args);
      case "report":
        return report(ctx, args, await ctx.taskDeps());
      case "reports":
        return reports(ctx, args);
      case "labelling":
        return labelling(ctx, args);
      default:
        throw new UsageError(
          "evals needs: scorecard | run | runs | show | label | calibration | judge | self | report | reports | labelling",
        );
    }
  },
};

type Ctx = Parameters<CliCommand["run"]>[0];

/** The definitions of core and of the registry's plugins too, so a plugin agent has a scorecard and its cases are read (E6). */
function definitionsOf(ctx: Ctx) {
  return fsDefinitions(
    ctx.agentsDir,
    ctx.db === ":memory:"
      ? []
      : registeredRoots(
          registryFileFor(ctx.db),
          corePluginRoot(ctx.agentsDir).serverRoot,
        ),
  );
}

function scorecard(ctx: Ctx, args: string[]): number {
  const [target, ...extra] = args;
  if (extra.length > 0) {
    throw new UsageError("evals scorecard needs at most one <target>");
  }
  const since = ctx.flags.since;
  if (since !== undefined && typeof since !== "string") {
    throw new UsageError("--since needs a value");
  }
  let view: ReturnType<typeof scorecardsView>;
  try {
    view = scorecardsView(
      scorecardsInput(definitionsOf(ctx), ctx.store.evals),
      {
        ...(target && { target }),
        since: parseSince(since, Date.now()),
      },
    );
  } catch (e) {
    if (e instanceof ScorecardsError && e.code === "bad_request") {
      throw new UsageError(e.message);
    }
    throw e;
  }
  for (const e of view.errors) {
    ctx.err(`${e.file}${e.field ? ` ${e.field}` : ""}: ${e.problem}`);
  }
  // A named target whose profile is not there has no scorecard to show.
  if (target && view.scorecards.length === 0) return 1;
  if (ctx.json) {
    ctx.out(JSON.stringify(view, null, 2));
    return 0;
  }
  view.scorecards.forEach((card, i) => {
    if (i > 0) ctx.out("");
    for (const line of scorecardLines(card)) ctx.out(line);
  });
  if (view.scorecards.length === 0) ctx.out("no scorecards");
  return 0;
}

function runs(ctx: Ctx, args: string[]): number {
  const [target, ...extra] = args;
  if (extra.length > 0) {
    throw new UsageError("evals runs needs at most one <target>");
  }
  const list = runsReader(ctx.store.evals).listRuns(target);
  if (ctx.json) {
    ctx.out(JSON.stringify({ runs: list }, null, 2));
    return 0;
  }
  for (const line of runListLines(list)) ctx.out(line);
  if (list.length === 0) ctx.out("no runs");
  return 0;
}

function show(ctx: Ctx, args: string[]): number {
  const [id, ...extra] = args;
  if (!id || extra.length > 0)
    throw new UsageError("evals show needs <run_id>");
  const view = runsReader(ctx.store.evals).getRun(id);
  if (!view) {
    ctx.err(`no run ${id}`);
    return 1;
  }
  if (ctx.json) {
    ctx.out(JSON.stringify(view, null, 2));
    return 0;
  }
  for (const line of runLines(view)) ctx.out(line);
  return 0;
}

function label(ctx: Ctx, args: string[]): number {
  const [taskId, rubric, verdict, ...extra] = args;
  if (!taskId || !rubric || extra.length > 0) {
    throw new UsageError("evals label needs <task_id> <rubric> pass|fail");
  }
  if (verdict !== "pass" && verdict !== "fail") {
    throw new UsageError(`verdict must be pass or fail, got '${verdict}'`);
  }
  try {
    const { split } = recordLabel(labelDeps(ctx), {
      taskId,
      rubric,
      verdict,
      by: "human",
    });
    ctx.out(`labeled ${taskId} ${rubric} ${verdict} (split ${split})`);
    return 0;
  } catch (e) {
    if (!(e instanceof LabelError)) throw e;
    ctx.err(e.message);
    return 1;
  }
}

function calibration(ctx: Ctx, args: string[]): number {
  if (args.length > 0)
    throw new UsageError("evals calibration takes no arguments");
  const rows = calibrationRows(labelDeps(ctx), one(ctx.flags, "rubric"));
  if (ctx.json) {
    ctx.out(JSON.stringify(rows, null, 2));
    return 0;
  }
  if (rows.length === 0) ctx.out("no judged items");
  else for (const line of calibrationLines(rows)) ctx.out(line);
  return 0;
}

function self(ctx: Ctx, args: string[]): number {
  if (args.length > 0) throw new UsageError("evals self takes no arguments");
  let since: string | null;
  try {
    since = parseSince(one(ctx.flags, "since"), Date.now());
  } catch (e) {
    if (e instanceof ScorecardsError) throw new UsageError(e.message);
    throw e;
  }
  const definitions = definitionsOf(ctx);
  const measures = readSelfMeasures(
    {
      store: ctx.store.evals,
      cases: () => loadAllCases(definitions).cases,
    },
    since === null ? {} : { since },
  );
  if (ctx.json) {
    ctx.out(JSON.stringify(measures, null, 2));
    return 0;
  }
  for (const line of selfMeasuresLines(measures)) ctx.out(line);
  return 0;
}

/** `evals labelling`: the view, the switch, or one item labelled now (L2). */
async function labelling(ctx: Ctx, args: string[]): Promise<number> {
  const [verb, ...rest] = args;
  if (verb === undefined) return labellingList(ctx);
  if (verb === "run") return labellingRun(ctx, rest);
  if ((verb !== "on" && verb !== "off") || rest.length > 0) {
    throw new UsageError("evals labelling takes on, off or run");
  }
  const maxRunning = numberFlag(
    ctx.flags,
    "max-running",
    isRunningLimit,
    "a whole number above 0",
  );
  const [dailyUsd, taskUsd] = ["daily-usd", "task-usd"].map((name) =>
    numberFlag(ctx.flags, name, isAmountUsd, "a number of USD above 0"),
  );
  const settings = ctx.store.evals.setLabellingSettings({
    enabled: verb === "on",
    ...(maxRunning !== undefined && { maxRunning }),
    ...(dailyUsd !== undefined && { dailyUsd }),
    ...(taskUsd !== undefined && { taskUsd }),
  });
  ctx.out(
    ctx.json
      ? JSON.stringify(settings, null, 2)
      : labellingSettingsLine(settings),
  );
  return 0;
}

async function labellingList(ctx: Ctx): Promise<number> {
  const state = one(ctx.flags, "state");
  if (state !== undefined && !isLabellingState(state)) {
    throw new UsageError(
      `--state must be one of ${LABELLING_STATES.join(", ")}, got '${state}'`,
    );
  }
  const view = labellingView(labellingDepsFor(await ctx.taskDeps()), {
    ...(state !== undefined && { state }),
    limit: MAX_LABELLING_LIMIT,
  });
  if (ctx.json) {
    ctx.out(JSON.stringify(view, null, 2));
    return 0;
  }
  for (const line of labellingLines(view)) ctx.out(line);
  const total = state
    ? view.counts[state]
    : Object.values(view.counts).reduce((a, b) => a + b, 0);
  if (total > view.items.length) {
    ctx.out(`${total - view.items.length} more not shown`);
  }
  return 0;
}

async function labellingRun(ctx: Ctx, args: string[]): Promise<number> {
  const [ref, ...extra] = args;
  if (!ref || extra.length > 0) {
    throw new UsageError("evals labelling run needs <task_id>:<rubric>");
  }
  const agent = one(ctx.flags, "agent");
  const made = labelItem(await ctx.taskDeps(), ref, {
    trial: ctx.flags.trial === true,
    ...(agent !== undefined && { agent }),
  });
  if ("error" in made) {
    ctx.err(made.error);
    return 1;
  }
  ctx.out(ctx.json ? JSON.stringify(made, null, 2) : made.taskId);
  return 0;
}

/** `evals report`: opens a report as the human (ADR 0173); the same service as every other trigger. */
async function report(
  ctx: Ctx,
  args: string[],
  deps: TaskServiceDeps,
): Promise<number> {
  if (args.length !== 2) {
    throw new UsageError("evals report needs <target> and <what>");
  }
  const [target, what] = args;
  const tasks = ctx.flags.task;
  if (tasks !== undefined && !Array.isArray(tasks)) {
    throw new UsageError("--task needs a value");
  }
  const parsed = parseReport({
    target,
    what,
    kind: one(ctx.flags, "kind"),
    ...(tasks !== undefined && { task_ids: tasks }),
    ...(one(ctx.flags, "expected") !== undefined && {
      expected: one(ctx.flags, "expected"),
    }),
  });
  if ("error" in parsed) {
    throw new UsageError(parsed.error.replace(/^report_behaviour's /, ""));
  }
  const made = openReport(reportDepsFor(deps), {
    ...parsed.action,
    reporter: "human",
  });
  if ("error" in made) {
    ctx.err(made.error);
    return 1;
  }
  const { report: r, outcome, startError } = made;
  if (ctx.json) {
    ctx.out(JSON.stringify({ report: reportView(r), outcome }, null, 2));
  } else {
    // The id first: it is the contract.
    ctx.out(
      outcome === "opened"
        ? `${r.id} open (waits for the weekly review)`
        : `${r.id} ${outcome === "joined" ? "joined" : "started"} investigation ${r.investigationTask}`,
    );
  }
  if (startError !== undefined) {
    ctx.err(`recorded, but its investigation did not start: ${startError}`);
    return 1;
  }
  return 0;
}

/** `evals reports`: the inbox, newest first. */
function reports(ctx: Ctx, args: string[]): number {
  if (args.length > 0) throw new UsageError("evals reports takes no arguments");
  const target = one(ctx.flags, "target");
  const status = one(ctx.flags, "status");
  if (status !== undefined && !REPORT_STATUSES.includes(status)) {
    throw new UsageError(
      `--status must be one of ${REPORT_STATUSES.join(", ")}, got '${status}'`,
    );
  }
  const views = ctx.store.evals
    .reports({
      ...(target !== undefined && { target }),
      ...(status !== undefined && { status: status as ReportStatus }),
    })
    .map(reportView);
  if (ctx.json) {
    ctx.out(JSON.stringify({ reports: views }, null, 2));
    return 0;
  }
  for (const line of reportListLines(views)) ctx.out(line);
  if (views.length === 0) ctx.out("no reports");
  return 0;
}

/** `evals judge`: the weekly sample of real tasks, judged now. Takes the service so a test can fake it. */
export async function judgeCommand(
  ctx: Ctx,
  args: string[],
  service: Pick<EvalsService, "judgeSample">,
): Promise<number> {
  if (args.length > 0) {
    throw new UsageError(
      "evals judge takes no arguments, only --target --since --stale --max-items",
    );
  }
  const target = one(ctx.flags, "target");
  const maxItems = numberFlag(
    ctx.flags,
    "max-items",
    (n) => Number.isInteger(n) && n >= 1,
    "a whole number of 1 or more",
  );
  const stale = ctx.flags.stale === true;
  if (stale && ctx.flags.since !== undefined) {
    throw new UsageError("--stale has no period, so it does not take --since");
  }
  let since: string | null = null;
  try {
    since = parseSince(one(ctx.flags, "since"), Date.now());
  } catch (e) {
    if (e instanceof ScorecardsError) throw new UsageError(e.message);
    throw e;
  }
  const report = await service.judgeSample({
    ...(target !== undefined && { target }),
    ...(since !== null && { since }),
    ...(stale && { stale }),
    ...(maxItems !== undefined && { maxItems }),
  });
  if ("error" in report) {
    ctx.err(report.error);
    return 1;
  }
  if (ctx.json) {
    ctx.out(JSON.stringify(report, null, 2));
    return 0;
  }
  // The first pick is always judged, so nothing judged under the cap is no pick.
  if (stale && report.judged === 0 && !report.capped) {
    ctx.out("nothing is stale");
    return 0;
  }
  ctx.out(
    `judged ${report.judged}, cached ${report.cached}, unknown ${report.unknown}, cost $${report.costUsd.toFixed(2)}`,
  );
  if (report.capped)
    ctx.out(
      `capped: the $${SAMPLE_CAP_USD} cap of one call was reached; run it again for the rest`,
    );
  if (report.limited)
    ctx.out(
      `stopped early: ${report.created} new items judged, the limit of one call (--max-items); run it again for the rest`,
    );
  return 0;
}

async function startRun(ctx: Ctx, args: string[]): Promise<number> {
  const [target, ...extra] = args;
  if (!target || extra.length > 0) {
    throw new UsageError("evals run needs <target>");
  }
  const suite = one(ctx.flags, "suite");
  if (suite !== undefined && !SUITES.includes(suite)) {
    throw new UsageError(
      `--suite must be one of ${SUITES.join(", ")}, got '${suite}'`,
    );
  }
  const trials = numberFlag(
    ctx.flags,
    "trials",
    (n) => Number.isInteger(n) && n >= 1 && n <= MAX_TRIALS,
    `a whole number from 1 to ${MAX_TRIALS}`,
  );
  const budgetUsd = numberFlag(
    ctx.flags,
    "budget",
    (n) => Number.isFinite(n) && n > 0,
    "a number of USD above 0",
  );
  const started = evalsService(await ctx.taskDeps()).startRun(target, {
    createdBy: "human",
    ...(suite !== undefined && { suite: suite as RunSuite }),
    ...(trials !== undefined && { trials }),
    ...(budgetUsd !== undefined && { budgetUsd }),
  });
  if ("error" in started) {
    ctx.err(started.error);
    return 1;
  }
  // The id first: it is the contract, and the run goes on after this line.
  ctx.out(started.runId);
  // The trials are tasks that a running `serve` carries out; this process grades them.
  const report = await started.done;
  if (report.error) ctx.err(`run ${report.runId} failed: ${report.error}`);
  return report.status === "error" ? 1 : 0;
}
